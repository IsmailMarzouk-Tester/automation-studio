import { lstat, mkdir, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { StudioError } from "../core/model.ts";
import { regularDirectory, scriptRevision } from "../core/test-case.ts";
import { escapeHtml } from "../reporter/report.ts";
import type { GroupOutcome } from "../runner/suite.ts";
import { publishNewFile, replaceProjectFile } from "./project-files.ts";

const outcomes: GroupOutcome[] = ["passed", "failed", "flaky", "invalid", "blocked", "cancelled", "no-tests"];
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const marker = "<!doctype html>\n<!-- Automation Studio run history v1 -->";
type Case = { project: string; test: string; profile: string; environment: string; row: string; outcome: GroupOutcome; attempts: number };
type Run = { id: string; name: string; outcome: GroupOutcome; at: string; hasHtml: boolean; cases: Case[] };
type Doc = Record<string, unknown>;

function object(value: unknown): Doc {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid report object");
  return value as Doc;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("Invalid report list");
  return value;
}
function field(value: unknown): string {
  if (typeof value !== "string" || !value) throw new Error("Missing report field");
  return value;
}
function outcome(value: unknown): GroupOutcome {
  if (!outcomes.includes(value as GroupOutcome)) throw new Error("Unknown outcome");
  return value as GroupOutcome;
}

function summarize(doc: Doc, id: string, filename: string, modified: number): Run {
  if (doc.schemaVersion !== 1 || doc.id !== id) throw new Error("Unexpected report version or ID");
  const cases: Case[] = [];
  let started = typeof doc.startedAt === "string" ? Date.parse(doc.startedAt) : NaN;
  if (!Number.isFinite(started)) started = Infinity;
  function add(project: unknown, test: string, profile: string, browser: string, row: string, status: unknown, attempts: Doc[]) {
    for (const attempt of attempts) {
      const time = typeof attempt.startedAt === "string" ? Date.parse(attempt.startedAt) : NaN;
      if (Number.isFinite(time)) started = Math.min(started, time);
    }
    const last = attempts.at(-1);
    const environment = last?.windows ? "Windows / " + field(last.windows) : last?.android ? "Android / " + field(last.android) : field(last?.browser ?? browser);
    cases.push({ project: project === undefined ? "" : field(project), test, profile, environment, row, outcome: outcome(status), attempts: attempts.length });
  }
  function suite(data: Doc) {
    const profile = field(data.profile);
    const browser = field(data.browser);
    for (const item of list(data.cases)) {
      const entry = object(item);
      const excel = entry.excel ? object(entry.excel) : undefined;
      const row = excel ? field(excel.file) + " / " + field(excel.sheet) + " / row " + excel.row :
        entry.row == null ? "" : field(data.name) + " / row " + entry.row;
      add(data.project, field(entry.test), profile, browser, row, entry.outcome, list(entry.attempts).map(object));
    }
  }
  if (filename === "collection.json") {
    for (const item of list(doc.targets)) {
      const target = object(item);
      outcome(target.outcome);
      if (target.report) suite(object(target.report));
    }
  } else if (filename === "suite.json") suite(doc);
  else {
    list(doc.steps);
    const source = doc.source ? object(doc.source) : undefined;
    add(doc.project, field(source?.file ?? doc.test), field(doc.profile), field(doc.browser), "", doc.outcome, [doc]);
  }
  return { id, name: field(filename === "result.json" ? doc.test : doc.name), outcome: outcome(doc.outcome),
    at: new Date(Number.isFinite(started) ? started : modified).toISOString(), cases, hasHtml: false };
}

export async function readRunHistory(folder: string) {
  await regularDirectory(folder);
  const entries = await readdir(folder, { withFileTypes: true });
  const runs: Run[] = [];
  const skipped: string[] = [];
  for (const entry of entries) {
    if (!uuid.test(entry.name) || !entry.isDirectory() || entry.isSymbolicLink()) continue;
    const path = join(folder, entry.name);
    try {
      await regularDirectory(path);
      const files = await readdir(path, { withFileTypes: true });
      const json = files.filter(file => ["result.json", "suite.json", "collection.json"].includes(file.name));
      if (json.length !== 1 || !json[0].isFile() || json[0].isSymbolicLink()) throw new Error("Incomplete report");
      const file = join(path, json[0].name);
      const info = await lstat(file);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 64 * 1024 * 1024) throw new Error("Unreadable report");
      const run = summarize(object(JSON.parse(await readFile(file, "utf8"))), entry.name, json[0].name, info.mtimeMs);
      run.hasHtml = files.some(file => file.name === "report.html" && file.isFile() && !file.isSymbolicLink());
      runs.push(run);
    } catch { skipped.push(entry.name); }
  }
  runs.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  return { runs, skipped: skipped.sort() };
}

type History = Awaited<ReturnType<typeof readRunHistory>>;
export function historyStats({ runs }: History) {
  const days = new Map<string, { runs: number; passed: number; failed: number; flaky: number; other: number }>();
  type Check = { item: Case; firstFailure?: string; lastIssue?: string; issueRun?: Run; failed: number; flaky: number };
  const checks = new Map<string, Check>();
  let attempts = 0;
  let executed = 0;
  for (const run of runs) {
    const date = run.at.slice(0, 10);
    const day = days.get(date) ?? { runs: 0, passed: 0, failed: 0, flaky: 0, other: 0 };
    day.runs++;
    if (run.outcome === "passed" || run.outcome === "failed" || run.outcome === "flaky") day[run.outcome]++;
    else day.other++;
    days.set(date, day);
    for (const item of run.cases) {
      attempts += item.attempts;
      if (item.attempts) executed++;
      const key = JSON.stringify([item.project, item.test, item.profile, item.environment, item.row]);
      const check: Check = checks.get(key) ?? { item, failed: 0, flaky: 0 };
      check.item = item;
      if (item.outcome === "failed" || item.outcome === "flaky") {
        check[item.outcome]++;
        check.lastIssue = run.at;
        check.issueRun = run;
        if (item.outcome === "failed") check.firstFailure ??= run.at;
      }
      checks.set(key, check);
    }
  }
  const issues = [...checks.values()].filter(item => item.issueRun).sort((a, b) => b.lastIssue!.localeCompare(a.lastIssue!));
  return { days, issues, executed, attempts };
}

const dateLabel = (value: string) => value.slice(0, 19).replace("T", " ");
function runLink(run: Run, label: string) {
  return run.hasHtml ? '<a href="./' + run.id + '/report.html">' + escapeHtml(label) + '</a>' : escapeHtml(label);
}
function table(columns: string[], rows: string[][]) {
  return '<div class="scroll"><table><thead><tr>' + columns.map(h => "<th scope=\"col\">" + h + "</th>").join("") +
    "</tr></thead><tbody>" + rows.map(row => "<tr>" + row.map(cell => "<td>" + cell + "</td>").join("") + "</tr>").join("") + "</tbody></table></div>";
}

export function renderHistory(history: History) {
  const { runs, skipped } = history;
  const { days, issues, executed, attempts } = historyStats(history);
  const recent = runs.slice(-50).reverse();
  const daily = [...days.entries()].slice(-14).reverse();
  return marker + '<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' +
    '<title>Run history · Automation Studio</title><style>body{margin:0;background:#f7f8fa;color:#172431;font:16px/1.5 system-ui}' +
    'main{max-width:1100px;margin:auto;padding:32px 20px}h1{margin:0}h2{margin:32px 0 8px}p{margin:8px 0;color:#3c5061}a{color:#104e82}' +
    '.scroll{overflow:auto}table{width:100%;border-collapse:collapse;background:white}th,td{padding:9px 12px;border-bottom:1px solid #cad4df;text-align:left}' +
    'th{font-weight:600;background:#eaf0f4}small{display:block;color:#485b6b}a:focus{outline:3px solid #d69200}</style><main><h1>Run history</h1>' +
    "<p>" + runs.length + " saved runs · " + executed + " executed cases · " + attempts + " attempts</p>" +
    (skipped.length ? "<details><summary>" + skipped.length + " unreadable or incomplete report folders</summary><ul>" +
      skipped.map(id => "<li>" + escapeHtml(id) + "</li>").join("") + "</ul></details>" : "") +
    (runs.length ? "<h2>Recent runs</h2>" + table(["Report time (UTC)", "Run", "Outcome", "Cases"], recent.map(run =>
      [dateLabel(run.at), runLink(run, run.name), escapeHtml(run.outcome), String(run.cases.length)])) +
      (runs.length > 50 ? "<p>Showing the most recent 50 runs.</p>" : "") +
      "<h2>Outcomes by day</h2>" + table(["UTC date", "Runs", "Passed", "Failed", "Flaky", "Other"], daily.map(([date, d]) =>
        [date, d.runs, d.passed, d.failed, d.flaky, d.other].map(String))) +
      "<p>Up to 14 active UTC days. Other includes blocked, invalid, cancelled and no-tests runs.</p>" +
      "<h2>Failed and flaky cases</h2>" + (issues.length ? table(["Case", "Profile / target", "Failed", "Passed on retry", "First observed failure (UTC)", "Latest outcome", "Last issue (UTC)"],
        issues.slice(0, 100).map(c => [escapeHtml(c.item.test) + (c.item.row ? "<small>" + escapeHtml(c.item.row) + "</small>" : ""),
          escapeHtml(c.item.profile + " / " + c.item.environment) + (c.item.project ? "<small>" + escapeHtml(c.item.project) + "</small>" : ""), String(c.failed), String(c.flaky), c.firstFailure ? dateLabel(c.firstFailure) : "-",
          escapeHtml(c.item.outcome), runLink(c.issueRun!, dateLabel(c.lastIssue!))])) : "<p>No failed or flaky cases in these reports.</p>") :
      "<p>Run a test to create the first report in this folder.</p>") + "</main></html>\n";
}

export async function writeRunHistory(folder: string) {
  const root = resolve(folder);
  await mkdir(root, { recursive: true });
  const history = await readRunHistory(root);
  const html = renderHistory(history);
  const file = join(root, "studio-history.html");
  try { await publishNewFile(file, html); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const locate = async () => {
      await regularDirectory(root);
      const info = await lstat(file);
      if (!info.isFile() || info.isSymbolicLink()) throw new StudioError("invalid", "Choose a folder with a regular Studio history file.");
      return file;
    };
    const old = await readFile(await locate(), "utf8");
    if (!old.startsWith(marker)) throw new StudioError("invalid", "A different document already uses studio-history.html in this folder.");
    await replaceProjectFile(locate, "studio-history.html", html, scriptRevision(old));
  }
  return { file, runs: history.runs.length, skipped: history.skipped.length };
}
