import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { validPart } from "../core/test-case.ts";
import { StudioError } from "../core/model.ts";
import type { Result } from "../core/model.ts";
import type { runSuite, GroupOutcome } from "../runner/suite.ts";
import type { runCollection } from "../runner/suite-collection.ts";

type DatedReport<T> = Omit<T, "startedAt" | "project"> & { startedAt?: string; project?: string };
type SuiteReport = DatedReport<Awaited<ReturnType<typeof runSuite>>>;
type CollectionReport = DatedReport<Awaited<ReturnType<typeof runCollection>>>;
type Report = Result | SuiteReport | CollectionReport;
type ReportCase = { name: string; group: string; outcome: GroupOutcome; attempts: Result[]; reason?: string;
  kind?: "listener" | "discovery" | "excluded" };

function escape(value: string) {
  return value.toWellFormed().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function xmlAttr(value: string) {
  return escape(value).replaceAll("\n", "&#10;").replaceAll("\r", "&#13;").replaceAll("\t", "&#9;");
}

export { escape as escapeHtml };

function fromSuite(report: SuiteReport): ReportCase[] {
  const group = [report.name, report.profile, report.browser].join(" / ");
  return [
    ...report.cases.map(entry => ({
      name: entry.test + (entry.excel ? " [" + entry.excel.file + " / " + entry.excel.sheet + " / row " + entry.excel.row + "]" :
        entry.row === null ? "" : " [row " + entry.row + "]"),
      group: entry.attempts.length && entry.attempts.every(a => a.windows && a.browser === "none") ?
        [report.name, report.profile, "Windows"].join(" / ") : entry.attempts.length && entry.attempts.every(a => a.android && a.browser === "none") ?
        [report.name, report.profile, "Android"].join(" / ") : group,
      outcome: entry.outcome, attempts: entry.attempts, reason: entry.reason
    })),
    ...(report.listeners ?? []).map(event => ({ kind: "listener" as const, name: event.phase + " " + event.listener, group,
      outcome: event.outcome, attempts: [], reason: event.reason })),
    ...(report.reason ? [{ kind: "discovery" as const, name: report.name, group, outcome: report.outcome, attempts: [], reason: report.reason }] : []),
    ...report.excludedDrafts.map(name => ({ kind: "excluded" as const, name, group, outcome: "cancelled" as const, attempts: [], reason: "Unverified draft excluded from smoke." }))
  ];
}

function describe(report: Report) {
  let cases: ReportCase[];
  if ("targets" in report) {
    cases = report.targets.flatMap(target => "report" in target && target.report ? fromSuite(target.report) : [{
      kind: "discovery" as const, name: target.suite, group: target.profile + " / " + target.browser,
      outcome: target.outcome, attempts: [], reason: "reason" in target ? target.reason : undefined
    }]);
  } else if ("cases" in report) cases = fromSuite(report);
  else cases = [{
    name: report.test, group: report.profile + " / " + report.browser,
    outcome: report.outcome, attempts: [report], reason: report.reason
  }];
  return { title: "name" in report ? report.name : report.test, cases };
}

function caseMessage(entry: ReportCase): string {
  if (entry.outcome === "flaky") return "Passed only after retry. Review the failed attempt.";
  return entry.reason ?? entry.attempts.at(-1)?.reason ?? entry.outcome;
}

function evidenceFiles(attempt: Result) {
  const labels = { "failure.png": "Failure screenshot", "trace.zip": "Playwright trace", "failure.webm": "Failure video" };
  return (attempt.evidence?.files ?? []).map(file => ({
    label: Object.hasOwn(labels, file) ? labels[file as keyof typeof labels] : "Screenshot at step " + file.slice(5, -4),
    href: "../evidence/" + encodeURIComponent(attempt.id) + "/" + encodeURIComponent(file)
  }));
}

function attemptText(attempt: Result, number: number) {
  const details = attempt.steps.flatMap((step, index) => {
    const heading = (index + 1) + ". " + step.status.toUpperCase() + " " + step.action + (step.target ? " " + step.target : "");
    return [
      heading + (step.casePath?.length ? " [" + step.casePath.join(" → ") + "]" : "") +
        (step.keywordPath?.length ? " [keyword " + step.keywordPath.join(" -> ") + "]" : ""),
      ...(step.reason ? [step.reason] : []),
      ...(step.locatorFallback ? [
        (step.status === "passed" ? "Locator proposal for review: " : "Fallback used by failed step: ") +
          JSON.stringify(step.locatorFallback.used), "Primary locator: " + JSON.stringify(step.locatorFallback.primary)
      ] : []),
      ...(step.status === "failed" && step.expected !== undefined
        ? ["Expected: " + JSON.stringify(step.expected), "Actual: " + (step.actual === undefined ? "unavailable" : JSON.stringify(step.actual))]
        : [])
    ];
  });
  const listeners = (attempt.listeners ?? []).map(event => `${event.phase} ${event.listener} - ${event.outcome}${event.reason ? ": " + event.reason : ""}`);
  const files = evidenceFiles(attempt).map(({ href }) => "Browser evidence: " + href);
  const environment = attempt.android ? ["Android: " + (attempt.android === "fixture" ? "simulated fixture" : "Appium target")] : [];
  if (attempt.windows) environment.push("Windows: " + (attempt.windows === "fixture" ? "simulated fixture" : "Appium target"));
  const source = attempt.source ? ["Test source: " + attempt.source.file + " (SHA-256 " + attempt.source.sha256 + ")"] : [];
  return ["Attempt " + number + ": " + attempt.outcome, "Run ID: " + attempt.id, ...source, ...environment, ...details, ...listeners, ...files, ...(attempt.evidence?.issues ?? [])].join("\n");
}

function timeSeconds(entry: ReportCase) {
  return entry.attempts.flatMap(attempt => attempt.steps)
    .reduce((sum, step) => sum + (step.action === "callTestCase" || step.action === "callKeyword" ? 0 : step.durationMs), 0) / 1000;
}

export function renderJUnit(report: Report): string {
  const { title, cases } = describe(report);
  const isError = (outcome: GroupOutcome) => outcome === "invalid" || outcome === "blocked" || outcome === "no-tests";
  const failures = cases.filter(entry => entry.outcome === "failed" || entry.outcome === "flaky").length;
  const errors = cases.filter(entry => isError(entry.outcome)).length;
  const skipped = cases.filter(entry => entry.outcome === "cancelled").length;
  const seconds = cases.reduce((sum, entry) => sum + timeSeconds(entry), 0).toFixed(3);
  const rows = cases.map(entry => {
    const tag = entry.outcome === "cancelled" ? "skipped" : isError(entry.outcome) ? "error" : "failure";
    const message = caseMessage(entry);
    const details = entry.attempts.map((attempt, index) => attemptText(attempt, index + 1)).join("\n\n");
    const status = entry.outcome === "passed" ? "" :
      "<" + tag + ' message="' + xmlAttr(message) + '">' + escape(message + (details ? "\n" + details : "")) + "</" + tag + ">";
    return '<testcase name="' + xmlAttr(entry.name) + '" classname="' + xmlAttr(entry.group) + '" time="' +
      timeSeconds(entry).toFixed(3) + '">' + status +
      (details ? "<system-out>" + escape(details) + "</system-out>" : "") + "</testcase>";
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n<testsuites><testsuite name="' + xmlAttr(title) +
    '" tests="' + cases.length + '" failures="' + failures + '" errors="' + errors + '" skipped="' + skipped + '" time="' + seconds +
    '">\n' + rows.join("\n") + "\n</testsuite></testsuites>\n";
}

function runSummary(entries: ReportCase[]) {
  const cases = entries.filter(entry => !entry.kind);
  const executed = cases.filter(entry => entry.attempts.length > 0).length;
  const attempts = cases.reduce((sum, entry) => sum + entry.attempts.length, 0);
  const metrics: [string, number][] = [["Test cases", cases.length], ["Executed", executed], ["Attempts", attempts]];
  if (attempts > executed) metrics.push(["Retries", attempts - executed]);
  for (const status of ["passed", "failed", "flaky", "invalid", "blocked", "cancelled"] as const) {
    const count = cases.filter(entry => entry.outcome === status).length;
    if (count) metrics.push([status.charAt(0).toUpperCase() + status.slice(1), count]);
  }
  return '<dl class="metrics" aria-label="Run summary">' + metrics.map(([label, count]) =>
    "<div><dt>" + label + "</dt><dd>" + count + "</dd></div>").join("") + "</dl>";
}

function failedCheck(entries: ReportCase[]) {
  // Keep the original anchor indices when a case recovered on retry.
  const ordered = [...entries.entries()].sort(([, a], [, b]) => Number(a.outcome === "flaky") - Number(b.outcome === "flaky"));
  for (const [caseIndex, entry] of ordered) {
    for (let attemptIndex = entry.attempts.length - 1; attemptIndex >= 0; attemptIndex--) {
      const attempt = entry.attempts[attemptIndex];
      if (attempt.outcome === "passed") continue;
      const step = attempt.steps.find(s => s.status === "failed" && s.expected !== undefined) ??
        attempt.steps.find(s => s.status === "failed");
      if (!step) continue;
      const check = [step.action, step.target].filter(Boolean).join(" · ");
      const comparison = step.expected === undefined ? "" :
        "<dl><dt>Expected</dt><dd><code>" + escape(JSON.stringify(step.expected)) + "</code></dd><dt>Actual</dt><dd><code>" +
        escape(step.actual === undefined ? "Unavailable" : JSON.stringify(step.actual)) + "</code></dd></dl>";
      const heading = entry.outcome === "flaky" ? "Failed attempt before recovery" : "Failed check";
      return '<section class="failed-check"><h2>' + heading + '</h2><a href="#case-' + caseIndex + '-attempt-' + attemptIndex + '">' +
        escape(entry.name) + " · Attempt " + (attemptIndex + 1) + "</a><p>" + escape(check) + "</p>" + comparison + "</section>";
    }
  }
  return "";
}

export function renderHtml(report: Report): string {
  const { title, cases } = describe(report);
  const items = cases.map((entry, caseIndex) => {
    const attempts = entry.attempts.map((attempt, index) => '<details id="case-' + caseIndex + '-attempt-' + index + '"' + (attempt.outcome === "passed" ? "" : " open") +
      "><summary>Attempt " + (index + 1) + " · " + escape(attempt.outcome) + "</summary><pre>" +
      escape(attemptText(attempt, index + 1)) + "</pre>" + evidenceFiles(attempt).map(({ label, href }) =>
        '<p><a href="' + escape(href) + '">' + escape(label) + "</a></p>"
      ).join("") + "</details>").join("");
    return "<section><h2>" + escape(entry.name) + "</h2><p>" + escape(entry.group) + " · <strong>" +
      escape(entry.outcome.toUpperCase()) + "</strong></p><p>" + escape(caseMessage(entry)) + "</p>" + attempts + "</section>";
  }).join("");
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    "<title>" + escape(title) + "</title><style>" +
    "body{background:#10151c;color:#e8edf4;font:15px/1.6 system-ui;margin:0 auto;max-width:940px;padding:34px 20px}" +
    "h2{font-size:18px}section{padding:12px 18px;margin-top:14px;background:#18222e;border:1px solid #354558;border-radius:9px}" +
    "pre{white-space:pre-wrap;overflow-wrap:anywhere;color:#cbdbe9}summary{cursor:pointer;color:#adf0d2}" +
    "a{color:#a5d7ff}code,h2,a,dd{overflow-wrap:anywhere}.metrics{display:flex;flex-wrap:wrap;gap:14px 28px}.metrics dd{margin:0;font-size:1.45rem;font-weight:650}" +
    ".metrics dt{color:#c6d3df}.failed-check{border-left:4px solid #fbab91}.failed-check dd{margin-left:0}" +
    "</style><main><h1>" + escape(title) + "</h1><p><strong>" + escape(report.outcome.toUpperCase()) + "</strong></p>" +
    runSummary(cases) + failedCheck(cases) + items + "</main></html>\n";
}

export async function writeReports(report: Report, output: string) {
  if (typeof report.id !== "string" || !validPart(report.id)) throw new StudioError("invalid", "Invalid run report ID.");
  const root = resolve(output);
  await mkdir(root, { recursive: true });
  const folder = join(root, report.id);
  const basename = "targets" in report ? "collection.json" : "cases" in report ? "suite.json" : "result.json";
  const staging = await mkdtemp(join(root, ".studio-report-"));
  try {
    await writeFile(join(staging, basename), JSON.stringify(report, null, 2) + "\n");
    await writeFile(join(staging, "report.html"), renderHtml(report));
    await writeFile(join(staging, "junit.xml"), renderJUnit(report));
    await rename(staging, folder);
    return join(folder, basename);
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}
