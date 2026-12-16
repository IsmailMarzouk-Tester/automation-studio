import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { historyStats, readRunHistory, renderHistory, writeRunHistory } from "./history.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const runs = fileURLToPath(new URL("../../runs/", import.meta.url));
async function check(work: (folder: string) => Promise<void>) {
  await mkdir(runs, { recursive: true });
  const folder = await mkdtemp(join(runs, "history-check-"));
  try { await work(folder); } finally { await rm(folder, { recursive: true, force: true }); }
}
async function saved(root: string, name: string, data: object, html = true) {
  const id = randomUUID();
  const dir = join(root, id);
  await mkdir(dir);
  const file = join(dir, name);
  await writeFile(file, JSON.stringify({ schemaVersion: 1, id, ...data }));
  if (html) await writeFile(join(dir, "report.html"), "<p>Local report</p>");
  return { id, dir, file };
}
const day = (n: number) => "2026-11-" + n + "T08:00:00.000Z";
const attempt = (n: number, outcome: string) => ({ test: "Check.ts", profile: "qa", browser: "chromium", startedAt: day(n), outcome, steps: [] });
const suite = { name: "Accounts", profile: "qa", browser: "chromium", excludedDrafts: ["Draft.ts"], listeners: [{ outcome: "failed" }] };
const entry = (n: number, outcome: string) => ({ test: "Check.ts", row: null, outcome, attempts: [attempt(n, outcome)] });

test("a later passing run updates the latest verdict without counting a retry", () => check(async root => {
  await saved(root, "result.json", attempt(22, "passed"));
  const first = await saved(root, "result.json", attempt(20, "failed"));
  await saved(root, "result.json", attempt(21, "failed"));
  const history = await readRunHistory(root);
  const { days, issues, executed, attempts } = historyStats(history);
  assert.equal(history.runs[0].id, first.id);
  assert.equal(executed, 3);
  assert.equal(attempts, 3);
  assert.equal(issues.length, 1);
  assert.deepEqual([issues[0].failed, issues[0].flaky, issues[0].firstFailure, issues[0].item.outcome], [2, 0, day(20), "passed"]);
  assert.deepEqual([...days.keys()], [20, 21, 22].map(n => day(n).slice(0, 10)));
}));

test("collection results preserve retry and row identities and exclude drafts, listeners and undiscovered tests", () => check(async root => {
  const flaky = { ...entry(20, "flaky"), excel: { file: "cases.xlsx", sheet: "Support", row: 6 }, attempts: [attempt(20, "failed"), attempt(20, "passed")] };
  const failed = { ...entry(20, "failed"), excel: { ...flaky.excel, row: 7 } };
  await saved(root, "collection.json", { name: "Matrix", outcome: "failed", targets: [
    { outcome: "failed", report: { ...suite, cases: [flaky, failed] } },
    { outcome: "cancelled", report: { ...suite, cases: [{ ...entry(20, "cancelled"), attempts: [] }] } },
    { outcome: "no-tests" }
  ] });
  const history = await readRunHistory(root);
  const stats = historyStats(history);
  assert.deepEqual([history.runs.length, stats.executed, stats.attempts], [1, 2, 3]);
  assert.deepEqual(stats.issues.map(c => [c.item.row, c.failed, c.flaky]).sort(), [["cases.xlsx / Support / row 6", 0, 1], ["cases.xlsx / Support / row 7", 1, 0]]);
  assert.deepEqual([...stats.days.values()], [{ runs: 1, passed: 0, failed: 1, flaky: 0, other: 0 }]);
}));

test("the same test name in two projects or two nested folders keeps independent history", () => check(async root => {
  const source = { file: "Settings/Check.ts" };
  await saved(root, "result.json", { ...attempt(20, "failed"), project: "Alpha", source });
  await saved(root, "result.json", { ...attempt(21, "passed"), project: "Beta", source });
  await saved(root, "result.json", { ...attempt(21, "passed"), project: "Alpha", source: { file: "Login/Check.ts" } });
  const stats = historyStats(await readRunHistory(root));
  assert.equal(stats.issues.length, 1);
  assert.deepEqual([stats.issues[0].item.project, stats.issues[0].item.test, stats.issues[0].item.outcome], ["Alpha", source.file, "failed"]);
}));

test("unreadable report folders remain intact and missing HTML produces no report link", () => check(async root => {
  const old = await saved(root, "suite.json", { ...suite, name: "<script> &", outcome: "no-tests", cases: [] }, false);
  await utimes(old.file, new Date(day(18)), new Date(day(18)));
  const v2 = await saved(root, "suite.json", { schemaVersion: 2 });
  const mismatch = await saved(root, "result.json", { ...attempt(21, "passed"), id: "different" });
  const bad = await saved(root, "suite.json", {});
  await writeFile(bad.file, "{");
  await mkdir(join(root, ".stage-temp"));
  await mkdir(join(root, "evidence"));
  const history = await readRunHistory(root);
  assert.deepEqual(history.skipped, [bad.id, mismatch.id, v2.id].sort());
  assert.equal(history.runs[0].at, day(18));
  const html = renderHistory(history);
  assert.match(html, /&lt;script&gt; &amp;/);
  assert.ok(!html.includes("<script>") && !html.includes("href="));
  assert.equal(await readFile(bad.file, "utf8"), "{");
}));

test("history refresh is repeatable and protects other documents using its filename", () => check(async root => {
  const folder = join(root, "Reports");
  const empty = await writeRunHistory(folder);
  assert.equal(empty.runs, 0);
  assert.match(await readFile(empty.file, "utf8"), /first report/);
  const single = await saved(folder, "result.json", { ...attempt(21, "failed"), android: "fixture", source: { file: "Nested/Save.ts" } });
  const original = await readFile(single.file);
  await writeRunHistory(folder);
  const html = await readFile(empty.file, "utf8");
  assert.ok(html.includes("./" + single.id + "/report.html") && html.includes("Nested/Save.ts") && html.includes("Android / fixture"));
  await writeRunHistory(folder);
  assert.equal(await readFile(empty.file, "utf8"), html);
  assert.deepEqual(await readFile(single.file), original);
  await writeFile(empty.file, "Team notes");
  await assert.rejects(writeRunHistory(folder), /different document/);
  assert.equal(await readFile(empty.file, "utf8"), "Team notes");
}));
