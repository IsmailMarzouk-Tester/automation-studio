import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { locateScript, regularDirectory, validPart } from "../core/test-case.ts";
import { StudioError } from "../core/model.ts";
import { browserNames } from "../engine-web/browser.ts";
import type { BrowserName } from "../engine-web/browser.ts";
import { writeReports } from "../reporter/report.ts";
import { parseDataSource, parseSuite, runSuite } from "../runner/suite.ts";
import type { Binding, DataSource, GroupOutcome } from "../runner/suite.ts";
import { parseCollection, runCollection } from "../runner/suite-collection.ts";
import { projectFileName, readDataRows, readSqliteDataRows, readSuiteFile, resolveProjectFile } from "../runner/suite-data.ts";
import { readExcelSheet } from "../runner/excel-data.ts";
import { readProject } from "../core/project.ts";
import { reportsFolder } from "./run-case.ts";
import { publishNewFile } from "./project-files.ts";

type GroupChoice = { kind: "suite" | "collection"; filename: string };
export type DataBinding = Binding;
export type NewSuite = { name: string; tests: string[]; retries: number; tags: string[]; data?: Record<string, DataBinding> };
export type NewCollection = ReturnType<typeof parseCollection>;
export type GroupRequest = ({ kind: "suite"; filename: string; profile: string; browser: BrowserName; parallel: number; tag?: string }
  | { kind: "collection"; filename: string }) & { evidence?: boolean };
export type GroupTarget = GroupRequest & { root: string; demo: boolean };
type Row = { target: string; test: string; row: number | null; outcome: GroupOutcome; attempts: number;
  reason?: string; expected?: string; actual?: string | null };
export type GroupResult = { id: string; name: string; outcome: GroupOutcome; total: number; attempts: number;
  rows: Row[]; issues: string[]; reportSaved: boolean };

async function projectFiles(root: string, directory: string, extension: RegExp): Promise<string[]> {
  const folder = join(root, directory);
  try { await regularDirectory(folder); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  const entries = await readdir(folder, { withFileTypes: true });
  return entries.filter(entry => entry.isFile() && validPart(entry.name) && extension.test(entry.name))
    .map(entry => entry.name).sort();
}

export async function listGroups(root: string): Promise<GroupChoice[]> {
  const [suites, collections] = await Promise.all([
    projectFiles(root, "Test Suites", /\.json$/i), projectFiles(root, "Test Suite Collections", /\.json$/i)
  ]);
  return [...suites.map(filename => ({ kind: "suite" as const, filename })),
    ...collections.map(filename => ({ kind: "collection" as const, filename }))];
}

export function listDataFiles(root: string) {
  return projectFiles(root, "Data Files", /\.(csv|json|xlsx)$/i);
}

export async function dataColumns(root: string, selection: string | DataSource): Promise<{ columns: string[]; count: number; sheet?: string }> {
  const { file, source, sheet } = parseDataSource(typeof selection === "string" ? { file: selection } : selection);
  if (source === "excel") {
    const path = await resolveProjectFile(root, "Data Files", projectFileName(file, ".xlsx"));
    const book = await readExcelSheet(path, sheet);
    if (!book.rows.length) throw new StudioError("invalid", "Worksheet " + book.sheet + " has a header but no data rows.");
    return { columns: book.columns, count: book.rows.length, sheet: book.sheet };
  }
  const rows = source === "sqlite" ? await readSqliteDataRows(root, file) : await readDataRows(root, file);
  const columns = Object.keys(rows[0]).filter(name => name && rows.every(row => Object.hasOwn(row, name)));
  if (!columns.length) throw new StudioError("invalid", "The file needs at least one column present in every row.");
  return { columns, count: rows.length };
}

export async function createSuite(root: string, input: NewSuite): Promise<GroupChoice> {
  const { name, tests, retries, tags } = input;
  validateName(name, "suite");
  if (!Array.isArray(tests) || !tests.length || tests.some(id => typeof id !== "string") || new Set(tests).size !== tests.length)
    throw new StudioError("invalid", "Choose at least one test and include each test once.");
  if (!Array.isArray(tags) || tags.some(tag => typeof tag !== "string" || !tag.trim()) || !Number.isInteger(retries))
    throw new StudioError("invalid", "Choose a retry count and valid suite tags.");
  const uniqueTags = [...new Set(tags.map(tag => tag.trim()))];
  const data = input.data ?? {};
  if (Object.keys(data).some(id => !tests.includes(id))) throw new StudioError("invalid", "Bind data to a selected test.");
  const entries = tests.map(test => ({ test, tags: uniqueTags, data: data[test] }));
  const suite = parseSuite(JSON.stringify({ schemaVersion: 1, name, retries, tests: entries }));
  const preview = new Map<string, string[]>();
  for (const entry of suite.tests) {
    await locateScript(root, entry.test);
    if (!entry.data) continue;
    const { file, bindings, source, sheet } = entry.data;
    const key = JSON.stringify([file, source, sheet]);
    const columns = preview.get(key) ?? (await dataColumns(root, entry.data)).columns;
    preview.set(key, columns);
    for (const column of Object.values(bindings)) {
      if (!columns.includes(column)) throw new StudioError("invalid", "Column " + column + " must exist in every row of " + file + ".");
    }
  }
  const source = JSON.stringify({ schemaVersion: 1, ...suite }, null, 2) + "\n";
  return saveDefinition(root, "suite", name, source);
}

export async function createCollection(root: string, input: NewCollection): Promise<GroupChoice> {
  validateName(input.name, "collection");
  const { name, parallel, targets } = parseCollection(JSON.stringify({ schemaVersion: 1, name: input.name,
    parallel: input.parallel, targets: input.targets }));
  const suites = new Set(targets.map(target => target.suite));
  for (const file of suites) parseSuite(await readSuiteFile(root, "Test Suites", file));
  const profiles = new Set(targets.map(target => target.profile));
  for (const id of profiles) await readProject(join(root, "project.studio.json"), id);
  return saveDefinition(root, "collection", name, JSON.stringify({ schemaVersion: 1, name, parallel, targets }, null, 2) + "\n");
}

function validateName(name: string, kind: GroupChoice["kind"]) {
  if (typeof name !== "string" || name !== name.trim() || name.length > 100 || !validPart(name) || /\.json$/i.test(name))
    throw new StudioError("invalid", "Enter a " + kind + " name without a folder or file extension.");
}

async function saveDefinition(root: string, kind: GroupChoice["kind"], name: string, source: string): Promise<GroupChoice> {
  const filename = name + ".json";
  const directory = kind === "suite" ? "Test Suites" : "Test Suite Collections";
  const folder = join(root, directory);
  await regularDirectory(root);
  try {
    await mkdir(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw new StudioError("blocked", "Could not create the " + directory + " folder.");
  }
  await regularDirectory(folder);
  try {
    await publishNewFile(join(folder, filename), source);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new StudioError("invalid", "A " + kind + " with that name already exists.");
    throw new StudioError("blocked", "Could not save the " + kind + ". Check write access to " + directory + ".");
  }
  return { kind, filename };
}

export function groupTarget(root: string, demo: boolean, request: GroupRequest): GroupTarget {
  const filename = projectFileName(request.filename, ".json");
  const evidence = request.evidence === true;
  if (request.kind === "collection") return { kind: "collection", filename, root, demo, evidence };
  if (request.kind !== "suite" || typeof request.profile !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(request.profile) ||
      !browserNames.includes(request.browser) || !Number.isInteger(request.parallel) || request.parallel < 1 || request.parallel > 8)
    throw new StudioError("invalid", "Choose a suite, profile, supported browser and parallel count from 1 to 8.");
  if (request.tag !== undefined && typeof request.tag !== "string") throw new StudioError("invalid", "Choose a tag from the suite.");
  return { kind: "suite", filename, profile: request.profile, browser: request.browser, parallel: request.parallel,
    tag: request.tag?.trim(), root, demo, evidence };
}

export async function runStudioGroup(target: GroupTarget, signal?: AbortSignal): Promise<GroupResult> {
  const output = await reportsFolder(target.root, true).catch(() => null);
  const options = { manifest: join(target.root, "project.studio.json"), filename: target.filename, demo: target.demo,
    signal, reportOutput: output, evidenceOutput: target.evidence && output ? output : undefined };
  const report = target.kind === "collection" ? await runCollection(options)
    : await runSuite({ ...options, profile: target.profile, browser: target.browser, parallel: target.parallel,
      tags: target.tag ? [target.tag] : undefined });
  const rows: Row[] = [];
  const issues: string[] = [];
  let total = 0, attempts = 0;
  function summarize(suite: Awaited<ReturnType<typeof runSuite>>, label: string) {
    if (suite.reason) issues.push(label + " — " + suite.reason);
    for (const listener of suite.listeners ?? [])
      if (listener.outcome !== "passed") issues.push(label + " — " + listener.listener + " / " + listener.phase + ": " + (listener.reason ?? listener.outcome));
    for (const c of suite.cases) {
      total++;
      attempts += c.attempts.length;
      const last = c.attempts.at(-1);
      const platform = last?.windows ? "Windows" : last?.android ? "Android" : last?.browser;
      const description = platform && platform !== "none" ? label + " / " + platform : label;
      const failure = last?.steps.find(step => step.status === "failed");
      const entry = { target: description, test: c.test, row: c.excel?.row ?? c.row, outcome: c.outcome,
        attempts: c.attempts.length, reason: c.reason ?? last?.reason, expected: failure?.expected, actual: failure?.actual };
      if (rows.length < 100) rows.push(entry);
      else if (entry.outcome !== "passed") {
        const replace = rows.findLastIndex(row => row.outcome === "passed");
        if (replace >= 0) { rows.splice(replace, 1); rows.push(entry); }
      }
    }
  }
  if ("targets" in report) {
    for (const entry of report.targets) {
      const label = [entry.suite, entry.profile].join(" / ");
      if ("report" in entry && entry.report) summarize(entry.report, label);
      else issues.push(label + " / " + entry.browser + " — " + ("reason" in entry ? entry.reason : entry.outcome));
    }
  } else summarize(report, report.profile);
  let reportSaved = false;
  if (output) try {
    await reportsFolder(target.root, false);
    await writeReports(report, output);
    reportSaved = true;
  } catch { /* Show the completed verdict even if publishing the report failed. */ }
  return { id: report.id, name: report.name, outcome: report.outcome, total, attempts, rows, issues, reportSaved };
}
