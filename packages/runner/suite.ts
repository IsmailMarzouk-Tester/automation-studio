import { randomUUID } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { StudioError } from "../core/model.ts";
import type { ListenerEvent, Outcome, Profile, Result, SuiteListenerContext } from "../core/model.ts";
import { readProject } from "../core/project.ts";
import type { BrowserName } from "../engine-web/browser.ts";
import { readTestCase } from "../core/test-case.ts";
import { runSavedTest } from "./saved-test.ts";
import { recordingDraftHeader } from "../core/test-source.ts";
import { projectFileName, readDataRows, readSqliteDataRows, readSuiteFile, resolveProjectFile } from "./suite-data.ts";
import { readExcelSheet } from "./excel-data.ts";
import type { Sheet } from "./excel-data.ts";
import { listenerRun } from "./listeners.ts";

export type DataSource = { file: string; source?: "sqlite" | "excel"; sheet?: string };
export type Binding = DataSource & { bindings: Record<string, string> };
type ExcelRow = { file: string; sheet: string; row: number; sha256: string };
type BoundRow = { variables: Profile["variables"]; excel?: ExcelRow };
type SuiteEntry = { test: string; tags: string[]; data?: Binding };
type SuiteConfig = { name: string; retries: number; tests: SuiteEntry[] };
type SuiteCase = {
  test: string;
  row: number | null;
  excel?: ExcelRow;
  outcome: Outcome | "flaky";
  attempts: Result[];
  reason?: string;
};
export type GroupOutcome = SuiteCase["outcome"] | "no-tests";

export async function mapWithLimit<T, U>(items: readonly T[], parallel: number, run: (item: T) => Promise<U>): Promise<U[]> {
  const results: U[] = new Array(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await run(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, items.length) }, worker));
  return results;
}

export function groupOutcome(results: readonly { outcome: GroupOutcome }[]): GroupOutcome {
  if (!results.length) return "no-tests";
  const precedence = ["cancelled", "invalid", "blocked", "failed", "flaky", "no-tests"] as const;
  return precedence.find(status => results.some(entry => entry.outcome === status)) ?? "passed";
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new StudioError("invalid", label + " must be an object.");
  return value as Record<string, unknown>;
}

export function parseDataSource(value: unknown): DataSource {
  const data = object(value, "Suite test data");
  if (typeof data.file !== "string" || (data.source !== undefined && data.source !== "sqlite" && data.source !== "excel")) {
    throw new StudioError("invalid", "Data requires a filename, column bindings and a supported source.");
  }
  const excel = data.file.toLowerCase().endsWith(".xlsx");
  if ((data.source === "excel" && !excel) || (data.source === "sqlite" && excel) ||
      (data.sheet !== undefined && (!excel || typeof data.sheet !== "string" || !data.sheet.trim()))) {
    throw new StudioError("invalid", "Excel data requires an .xlsx workbook and an optional worksheet name.");
  }
  return {
    file: data.file, ...(data.source === "sqlite" ? { source: "sqlite" } : excel ? { source: "excel" } : {}),
    ...(typeof data.sheet === "string" ? { sheet: data.sheet } : {})
  };
}

export function parseSuite(text: string): SuiteConfig {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new StudioError("invalid", "Suite must contain valid JSON."); }
  const config = object(value, "Suite");
  if (config.schemaVersion !== 1 || typeof config.name !== "string" || !config.name.trim() ||
      !Array.isArray(config.tests)) {
    throw new StudioError("invalid", "Suite requires schemaVersion 1, a name, and tests.");
  }
  const retries = config.retries ?? 0;
  if (typeof retries !== "number" || !Number.isSafeInteger(retries) || retries < 0 || retries > 5) {
    throw new StudioError("invalid", "Suite retries must be an integer from 0 to 5.");
  }
  const tests = config.tests.map((value): SuiteEntry => {
    const entry = object(value, "Suite test");
    const tags = entry.tags ?? [];
    if (typeof entry.test !== "string" || !entry.test.trim() ||
        !Array.isArray(tags) || !tags.every(tag => typeof tag === "string" && tag.trim())) {
      throw new StudioError("invalid", "Each suite entry requires a test path and an optional list of tags.");
    }
    if (entry.data === undefined) return { test: entry.test, tags: tags as string[] };
    const data = object(entry.data, "Suite test data");
    const bindings = object(data.bindings, "Suite data bindings");
    if (!Object.keys(bindings).length) {
      throw new StudioError("invalid", "Data requires a filename, column bindings and a supported source.");
    }
    const source = parseDataSource(data);
    for (const [variable, column] of Object.entries(bindings)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(variable) || typeof column !== "string" || !column) {
        throw new StudioError("invalid", "Bindings map a valid variable name to a data column.");
      }
    }
    return { test: entry.test, tags: tags as string[], data: {
      ...source, bindings: bindings as Record<string, string>
    } };
  });
  return { name: config.name, retries, tests };
}

async function readBoundRows(root: string, binding: Binding, signal: AbortSignal, sheets: Map<string, Map<string, Sheet>>): Promise<BoundRow[]> {
  const columns = Object.entries(binding.bindings);
  if (binding.source === "excel") {
    const file = projectFileName(binding.file, ".xlsx");
    const path = await resolveProjectFile(root, "Data Files", file);
    const workbook = sheets.get(path) ?? new Map<string, Sheet>();
    const sheet = workbook.get(binding.sheet ?? "") ?? await readExcelSheet(path, binding.sheet, signal);
    for (const previous of workbook.values()) {
      if (previous.sha256 !== sheet.sha256) throw new StudioError("invalid", "The workbook changed during discovery. Run the suite again.");
    }
    workbook.set(binding.sheet ?? "", sheet);
    workbook.set(sheet.sheet, sheet);
    sheets.set(path, workbook);
    const indices = columns.map(([variable, name]) => {
      const index = sheet.columns.indexOf(name);
      if (index < 0) throw new StudioError("invalid", "Worksheet " + sheet.sheet + " has no column named " + name + ".");
      return { variable, index };
    });
    if (!sheet.rows.length) throw new StudioError("invalid", "Worksheet " + sheet.sheet + " has a header but no data rows.");
    return sheet.rows.map(([row, values]) => ({
      variables: Object.fromEntries(indices.map(({ variable, index }) => [variable, values[index]])),
      excel: { file, sheet: sheet.sheet, row, sha256: sheet.sha256 }
    }));
  }
  const rows = binding.source === "sqlite" ? await readSqliteDataRows(root, binding.file, signal) : await readDataRows(root, binding.file);
  return rows.map((row, index) => ({
    variables: Object.fromEntries(columns.map(([variable, column]) => {
      if (!Object.hasOwn(row, column)) throw new StudioError("invalid", "Data row " + (index + 1) + " is missing " + column + ".");
      return [variable, row[column]];
    }))
  }));
}

export async function runSuite(input: {
  manifest: string; filename: string; profile: string; browser: BrowserName;
  parallel: number; tags?: string[]; demo?: boolean; signal?: AbortSignal; evidenceOutput?: string; reportOutput?: string | null; recordVideo?: boolean;
}) {
  if (!Number.isSafeInteger(input.parallel) || input.parallel < 1 || input.parallel > 8) {
    throw new StudioError("invalid", "Use a parallel count from 1 to 8.");
  }
  if (basename(input.manifest) !== "project.studio.json") {
    throw new StudioError("invalid", "Suites require the project's project.studio.json manifest.");
  }
  const root = dirname(resolve(input.manifest));
  const suite = parseSuite(await readSuiteFile(root, "Test Suites", projectFileName(input.filename, ".json")));
  const entries = suite.tests.filter(entry => !input.tags?.length || input.tags.some(tag => entry.tags.includes(tag)));
  const project = await readProject(join(root, "project.studio.json"), input.profile);
  const queue: { id: string; revision: string; row: number | null; variables?: Profile["variables"]; excel?: ExcelRow }[] = [];
  const excludedDrafts: string[] = [];
  const sheets = new Map<string, Map<string, Sheet>>();
  const id = randomUUID();
  const metadata = { schemaVersion: 1 as const, id, startedAt: new Date().toISOString(), project: project.name,
    name: suite.name, browser: input.browser, profile: input.profile, excludedDrafts };
  const signal = input.signal ?? new AbortController().signal;
  function report(cases: SuiteCase[], outcome: GroupOutcome, events?: ListenerEvent[], reason?: string) {
    return { ...metadata, outcome, cases, ...(events?.length ? { listeners: events } : {}), ...(reason ? { reason } : {}) };
  }
  if (signal.aborted) return report([], "cancelled", undefined, "Suite cancelled before discovery.");
  if (!entries.length) return report([], "no-tests", undefined,
    suite.tests.length ? "No suite tests matched the selected tags: " + input.tags!.join(", ") : "No tests are configured in this suite.");
  let discovery = "Suite discovery";
  function discoveryFailure(error: unknown) {
    if (signal.aborted) return report([], "cancelled", undefined, "Suite cancelled during discovery.");
    if (!(error instanceof StudioError)) throw error;
    return report([], error.outcome, undefined, discovery + ": " + error.message);
  }
  try {
    for (const entry of entries) {
      discovery = "Test case " + entry.test;
      const test = await readTestCase(root, entry.test);
      if (test.source.split(/\r?\n/, 1)[0].replace(/^\uFEFF/, "") === recordingDraftHeader.trimEnd() &&
          (entry.tags.includes("smoke") || input.tags?.includes("smoke"))) {
        const { analyzeScript } = await import("../studio/script-view.ts");
        if (!analyzeScript(test.source).rows.some(row => row.kind === "keyword" && /^((ws|mobile|windows)\.)?verify/.test(row.name))) {
          excludedDrafts.push(test.id);
          continue;
        }
      }
      const binding = entry.data;
      if (!binding) {
        queue.push({ id: test.id, revision: test.revision, row: null });
        continue;
      }
      discovery = (binding.source === "excel" ? "Excel data" : "Data") + " for " + test.id + " (" + binding.file +
        (binding.sheet ? " / " + binding.sheet : "") + ")";
      const rows = await readBoundRows(root, binding, signal, sheets);
      for (const [index, row] of rows.entries()) queue.push({ id: test.id, revision: test.revision, row: index + 1, ...row });
    }
  } catch (error) { return discoveryFailure(error); }
  if (signal.aborted) return report([], "cancelled", undefined, "Suite cancelled during discovery.");
  if (!queue.length) return report([], "no-tests", undefined, "No runnable suite tests remain. Add a verification to the recorded drafts.");
  const context: SuiteListenerContext = { id, suite: suite.name, profile: input.profile, browser: input.browser, signal };
  let listeners: Awaited<ReturnType<typeof listenerRun<SuiteListenerContext>>> | undefined;
  if (project.listeners?.length) {
    discovery = "Suite listeners";
    try { listeners = await listenerRun(project, "Suite", context, { hookTimeoutMs: project.profile.runTimeoutMs }); }
    catch (error) { return discoveryFailure(error); }
  }
  try {
    await listeners?.before();
  } catch (cause) {
    const outcome = signal.aborted ? "cancelled" : cause instanceof StudioError ? cause.outcome : "failed";
    await listeners?.after(outcome);
    return report([], outcome, listeners?.events, outcome === "cancelled" ? "Suite cancelled during listener setup." : undefined);
  }

  const cases = await mapWithLimit(queue, input.parallel, async ({ id, revision, row, variables, excel }): Promise<SuiteCase> => {
    const attempts: Result[] = [];
    let outcome: SuiteCase["outcome"] = "cancelled";
    let reason: string | undefined;
    try {
      for (let attempt = 0; attempt <= suite.retries && !input.signal?.aborted; attempt++) {
        const result = await runSavedTest({
          id, revision, root, profile: input.profile, browser: input.browser,
          demo: input.demo === true, variables, instance: randomUUID(), evidenceOutput: input.evidenceOutput, reportOutput: input.reportOutput, recordVideo: input.recordVideo
        }, input.signal);
        attempts.push(result);
        outcome = result.outcome === "passed" && attempts.length > 1 ? "flaky" : result.outcome;
        if (outcome !== "failed") break;
      }
      if (input.signal?.aborted && outcome !== "passed" && outcome !== "flaky") outcome = "cancelled";
    } catch (cause) {
      outcome = cause instanceof StudioError ? cause.outcome : "invalid";
      reason = cause instanceof StudioError ? cause.message : "The test could not be loaded.";
    }
    return { test: id, row, outcome, attempts, reason, ...(excel ? { excel } : {}) };
  });
  const outcome = groupOutcome(cases);
  await listeners?.after(outcome);
  const events = listeners?.events ?? [];
  if (signal.aborted && listeners) return report(cases, "cancelled", events, "Suite cancelled before listener cleanup finished.");
  return report(cases, groupOutcome([...cases, ...events]), events);
}
