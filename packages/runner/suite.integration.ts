import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runSuite, parseSuite } from "./suite.ts";
import { parseCollection, runCollection } from "./suite-collection.ts";
import { parseCsv, parseJsonRows, readSqliteDataRows } from "./suite-data.ts";
import { renderHtml, renderJUnit } from "../reporter/report.ts";
import type { BrowserName } from "../engine-web/browser.ts";

const manifest = fileURLToPath(new URL("../../fixtures/profile/project.studio.json", import.meta.url));
const browser = (process.env.STUDIO_TEST_BROWSER || "chromium") as BrowserName;

test("suite data preserves quoted CSV fields and validates JSON row types", () => {
  assert.deepEqual(parseCsv('name,notes\r\n"QA, first","line 1\nline 2"\r\n"QA ""second""",\r\n'), [
    { name: "QA, first", notes: "line 1\nline 2" }, { name: 'QA "second"', notes: "" }
  ]);
  assert.throws(() => parseCsv('name,name\n1,2'), /unique/);
  assert.throws(() => parseCsv('name\n"no close'), /Unterminated/);
  assert.deepEqual(parseJsonRows('[{"number":4,"active":false}]'), [{ number: 4, active: false }]);
  assert.throws(() => parseJsonRows('[{"nested":[]}]'), /scalar/);
  assert.throws(() => parseSuite('{"schemaVersion":1,"name":"Bad"}'), /requires/);
});

test("suite and test listeners run in order, and a cleanup failure fails an otherwise passing suite", { timeout: 90_000 }, async () => {
  const runs = fileURLToPath(new URL("../../runs", import.meta.url));
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "listener-suite-"));
  try {
    await cp(dirname(manifest), root, { recursive: true });
    const configPath = join(root, "project.studio.json");
    await writeFile(configPath, JSON.stringify({ schemaVersion: 1, name: "Listeners", listeners: ["First.ts", "Second.ts"] }));
    const hooks = join(root, "Test Listeners");
    await mkdir(hooks);
    await writeFile(join(hooks, "First.ts"), `let prepared;
      export function beforeSuite({suite}) { if (suite !== 'Persistence Check') throw new Error('wrong suite'); }
      export async function beforeTest({web}) { prepared = true; await web.openBrowser('/'); await web.verifyValue('profile/name', 'Original'); }
      export async function afterTest({web}, outcome) {
        if (!prepared || outcome !== 'passed') throw new Error('wrong outcome');
        await web.verifyValue('profile/name','Studio QA');
      }
      export function afterSuite() { throw new Error('hidden-payload-123'); }`);
    await writeFile(join(hooks, "Second.ts"), `export function beforeSuite() {} export function beforeTest() {}
      export function afterTest() {} export function afterSuite(_, outcome) { if (outcome !== 'passed') throw new Error(); }`);
    const input = { manifest: configPath, filename: "Persistence Check.json", profile: "healthy", browser, parallel: 1, demo: true };
    const result = await runSuite(input);
    assert.equal(result.outcome, "failed", JSON.stringify(result));
    assert.equal(result.cases[0].outcome, "passed");
    assert.deepEqual(result.listeners?.map(e => [e.listener, e.phase, e.outcome]), [
      ["First.ts", "beforeSuite", "passed"], ["Second.ts", "beforeSuite", "passed"],
      ["Second.ts", "afterSuite", "passed"], ["First.ts", "afterSuite", "failed"]
    ]);
    assert.deepEqual(result.cases[0].attempts[0].listeners?.map(e => [e.listener, e.phase, e.outcome]), [
      ["First.ts", "beforeTest", "passed"], ["Second.ts", "beforeTest", "passed"],
      ["Second.ts", "afterTest", "passed"], ["First.ts", "afterTest", "passed"]
    ]);
    assert.match(renderJUnit(result), /failures="1"/);
    assert.doesNotMatch(JSON.stringify(result), /hidden-payload-123/);

    await writeFile(join(hooks, "First.ts"), `export function beforeSuite() { throw new Error('setup'); }
      export function afterSuite(_, outcome) { if (outcome !== 'failed') throw new Error(); }`);
    const rejected = await runSuite(input);
    assert.equal(rejected.outcome, "failed");
    assert.equal(rejected.cases.length, 0);
    assert.deepEqual(rejected.listeners?.map(e => [e.phase, e.outcome]), [["beforeSuite", "failed"], ["afterSuite", "passed"]]);
  } finally { if (dirname(root) === runs) await rm(root, { recursive: true, force: true }); }
});

test("a data-bound suite runs two independent browser rows and preserves result order", { timeout: 90_000 }, async () => {
  const base = { manifest, filename: "Profile Matrix.json", browser, profile: "healthy", parallel: 2, demo: true };
  assert.equal((await runSuite({ ...base, tags: ["unknown"] })).outcome, "no-tests");
  await assert.rejects(runSuite({ ...base, filename: "../Profile Matrix.json" }), /project folder/);
  const result = await runSuite({ ...base, tags: ["smoke"] });
  assert.equal(result.outcome, "passed", JSON.stringify(result));
  assert.deepEqual(result.cases.map(entry => entry.row), [1, 2]);
  assert.deepEqual(result.cases.map(entry => entry.attempts[0].steps[1].actual), ["Original", "Original"]);
  assert.deepEqual(result.cases.map(entry => entry.attempts[0].steps.at(-1)?.actual), ["QA, first", 'QA "second"']);
  assert.ok(result.cases.every(entry => {
    const last = entry.attempts[0].steps.at(-1);
    return last?.casePath?.join("/") === "Reusable/Update Name.ts/Reusable/Verify Name.ts";
  }));
  assert.equal(new Set(result.cases.map(entry => entry.attempts[0].id)).size, 2);
  const abort = new AbortController();
  abort.abort();
  const cancelled = await runSuite({ ...base, signal: abort.signal });
  assert.equal(cancelled.outcome, "cancelled");
  assert.ok(cancelled.cases.every(entry => !entry.attempts.length));
});

test("a read-only SQLite source binds query parameters and drives isolated browser rows", { timeout: 90_000 }, async () => {
  const runs = fileURLToPath(new URL("../../runs", import.meta.url));
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "sqlite-rows-"));
  try {
    await cp(dirname(manifest), root, { recursive: true });
    const database = "profiles.sqlite";
    const path = join(root, "Data Files", database);
    const db = new DatabaseSync(path);
    try {
      db.exec("CREATE TABLE fixture (id INTEGER PRIMARY KEY, name TEXT, cohort TEXT)");
      const insert = db.prepare("INSERT INTO fixture VALUES (?, ?, ?)");
      insert.run(1, "SQL row one", "Team 'QA'");
      insert.run(2, "SQL row two", "Team 'QA'");
      insert.run(3, "Excluded", "other");
    } finally { db.close(); }
    const writeSource = (name: string, query: string, parameters: (string | number)[] = [], databaseFile = database) =>
      writeFile(join(root, "Data Files", name), JSON.stringify({ database: databaseFile, query, parameters }));
    await writeSource("profiles.query.json", "SELECT name FROM fixture WHERE cohort = ? ORDER BY id", ["Team 'QA'"]);
    await writeSource("unsafe.json", "SELECT name FROM fixture; DELETE FROM fixture");
    await assert.rejects(readSqliteDataRows(root, "unsafe.json"), /one SELECT/);
    await writeSource("unsafe.json", "SELECT name FROM fixture", [], "../profiles.sqlite");
    await assert.rejects(readSqliteDataRows(root, "unsafe.json"), /project folder/);
    await writeSource("unsafe.json", "SELECT name, cohort AS name FROM fixture");
    await assert.rejects(readSqliteDataRows(root, "unsafe.json"), /unique/);
    await writeSource("unsafe.json", "SELECT NULL AS name");
    await assert.rejects(readSqliteDataRows(root, "unsafe.json"), /Convert NULL/);
    const cancel = new AbortController();
    cancel.abort();
    await assert.rejects(readSqliteDataRows(root, "profiles.query.json", cancel.signal), { outcome: "cancelled" });

    const filename = "SQLite Profile Matrix.json";
    await writeFile(join(root, "Test Suites", filename), JSON.stringify({
      schemaVersion: 1, name: "SQLite Profile Matrix", tests: [{ test: "Saved Profile Data.ts",
        data: { source: "sqlite", file: "profiles.query.json", bindings: { displayName: "name" } } }]
    }));
    const result = await runSuite({ manifest: join(root, "project.studio.json"), filename, browser, profile: "healthy", parallel: 2, demo: true });
    assert.equal(result.outcome, "passed", JSON.stringify(result));
    assert.deepEqual(result.cases.map(entry => entry.row), [1, 2]);
    assert.deepEqual(result.cases.map(entry => entry.attempts[0].steps.at(-1)?.actual), ["SQL row one", "SQL row two"]);
    assert.ok(result.cases.every(entry => entry.attempts[0].steps[1].actual === "Original"));
    const check = new DatabaseSync(path, { readOnly: true });
    try { assert.equal(check.prepare("SELECT COUNT(*) AS count FROM fixture").get()?.count, 3); }
    finally { check.close(); }
  } finally {
    if (dirname(root) === runs) await rm(root, { recursive: true, force: true });
  }
});

test("a collection preserves a green target and both attempts on the red target", { timeout: 90_000 }, async () => {
  assert.throws(() => parseCollection('{"schemaVersion":1,"name":"Empty","targets":[]}'), /requires/);
  const runs = fileURLToPath(new URL("../../runs", import.meta.url));
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "collection-check-"));
  try {
    await cp(dirname(manifest), root, { recursive: true });
    const filename = "Profile Comparison.json";
    await writeFile(join(root, "Test Suite Collections", filename), JSON.stringify({
      schemaVersion: 1, name: "Profile Comparison", parallel: 2,
      targets: ["healthy", "broken"].map(profile => ({ suite: "Persistence Check.json", profile, browser }))
    }));
    const collection = await runCollection({ manifest: join(root, "project.studio.json"), filename, demo: true, evidenceOutput: root });
    assert.equal(collection.outcome, "failed", JSON.stringify(collection));
    assert.deepEqual(collection.targets.map(target => target.outcome), ["passed", "failed"]);
    const red = collection.targets[1];
    assert.ok("report" in red && red.report);
    assert.deepEqual(red.report.cases[0].attempts.map(attempt => attempt.outcome), ["failed", "failed"]);
    assert.ok(red.report.cases[0].attempts.every(attempt => attempt.steps.at(-1)?.actual === "Original"));
    const html = renderHtml(collection);
    for (const attempt of red.report.cases[0].attempts) {
      assert.deepEqual(attempt.evidence?.files, ["failure.png", "trace.zip"]);
      assert.ok(html.includes(`href="../evidence/${attempt.id}/trace.zip"`));
    }
  } finally {
    if (dirname(root) === runs) await rm(root, { recursive: true, force: true });
  }
});
