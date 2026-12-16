import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { StudioSession } from "./session.ts";
import { runStudioGroup } from "./run-group.ts";
import { readRunHistory } from "./history.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const runs = fileURLToPath(new URL("../../runs/", import.meta.url));
const sample = fileURLToPath(new URL("../../fixtures/windows/", import.meta.url));
const suite = { kind: "suite", filename: "Windows settings.json", profile: "healthy", browser: "chromium", parallel: 3 } as const;

async function fixture(check: (root: string, studio: StudioSession) => Promise<void>) {
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "desktop-suite-"));
  try {
    for (const file of ["project.studio.json", "Profiles", "Test Cases", "Object Repository", "Test Suites"])
      await cp(join(sample, file), join(root, file), { recursive: true });
    const session = new StudioSession();
    await session.openProject(root, true);
    await check(root, session);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 3 }); }
}

test("Studio runs saved suites, reports exact failures and lists the runs in history", () => fixture(async (root, studio) => {
  assert.deepEqual(await studio.listGroups(), [{ kind: "suite", filename: suite.filename }]);
  for (const profile of ["healthy", "broken"]) {
    const result = await runStudioGroup(await studio.groupTarget({ ...suite, profile, tag: "smoke" }));
    const broken = profile === "broken";
    assert.equal(result.reportSaved, true);
    assert.deepEqual([result.total, result.attempts, result.outcome], [3, 3, broken ? "failed" : "passed"]);
    assert.deepEqual(result.rows.filter(row => row.outcome === "failed").map(row => row.test), broken ? ["Save display name.ts"] : []);
    if (broken) assert.deepEqual([result.rows[0].expected, result.rows[0].actual], ["Team QA", "Original"]);
    assert.ok(result.rows.every(row => row.target === profile + " / Windows"));
    const folder = dirname(await studio.reportHtml(result.id));
    const data = JSON.parse(await readFile(join(folder, "suite.json"), "utf8"));
    assert.equal(data.id, result.id);
    assert.equal(data.cases[0].attempts[0].steps.at(-1).actual, broken ? "Original" : "Team QA");
    assert.match(await readFile(join(folder, "junit.xml"), "utf8"), broken ? /tests="3" failures="1"/ : /tests="3" failures="0"/);
  }
  assert.equal((await readRunHistory(join(root, "Reports"))).runs.length, 2);
}));

test("a tester can create a reusable ordered suite and run it from a fresh session", () => fixture(async (root, studio) => {
  const tests = ["About and back.ts", "Save display name.ts"];
  const created = await studio.createSuite({ name: "Team QA", tags: ["team", " team ", "smoke"], retries: 1, tests });
  const saved = JSON.parse(await readFile(join(root, "Test Suites", created.filename), "utf8"));
  assert.deepEqual(saved, { schemaVersion: 1, name: "Team QA", retries: 1, tests: tests.map(test => ({ test, tags: ["team", "smoke"] })) });
  const fresh = new StudioSession();
  await fresh.openProject(root, true);
  assert.ok((await fresh.listGroups()).some(group => group.filename === "Team QA.json"));
  const result = await runStudioGroup(await fresh.groupTarget({ ...suite, profile: "broken", tag: "team", filename: created.filename }));
  assert.deepEqual(result.rows.map(row => [row.test, row.attempts, row.outcome]), [[tests[0], 1, "passed"], [tests[1], 2, "failed"]]);
}));

test("invalid and competing suite saves never overwrite an existing definition", () => fixture(async (root, studio) => {
  const input = { name: "New", tests: ["About and back.ts"], tags: [], retries: 0 };
  await assert.rejects(studio.createSuite({ ...input, name: "../outside" }), /suite name/);
  await assert.rejects(studio.createSuite({ ...input, tests: ["../Other.ts"] }), /Test Cases/);
  await assert.rejects(studio.createSuite({ ...input, tests: ["Absent.ts"] }), /locate/);
  await assert.rejects(studio.createSuite({ ...input, retries: 6 }), /retries/);
  await assert.rejects(studio.createSuite({ ...input, tests: [] }), /at least one/);
  const attempts = await Promise.allSettled([0, 1].map(retries => studio.createSuite({ ...input, retries })));
  const winner = attempts.findIndex(result => result.status === "fulfilled");
  assert.equal(attempts.filter(result => result.status === "fulfilled").length, 1);
  await assert.rejects(studio.createSuite(input), /already exists/);
  const saved = JSON.parse(await readFile(join(root, "Test Suites", "New.json"), "utf8"));
  assert.equal(saved.retries, winner);
}));

test("collections keep their own profiles, retries, and incomplete targets", () => fixture(async (root, studio) => {
  const directory = join(root, "Test Suite Collections");
  await mkdir(directory);
  const file = "Release.json";
  await writeFile(join(root, "Test Suites", "Save.json"), JSON.stringify({ schemaVersion: 1, name: "Save", retries: 1,
    tests: [{ test: "Save display name.ts" }] }));
  const targets = ["healthy", "broken"].map(profile => ({ suite: "Save.json", profile, browser: "chromium" }));
  await writeFile(join(directory, file), JSON.stringify({ schemaVersion: 1, name: "Release", parallel: 2, targets }));
  const selection = { kind: "collection", filename: file } as const;
  assert.ok((await studio.listGroups()).some(item => item.kind === selection.kind && item.filename === file));
  const result = await runStudioGroup(await studio.groupTarget(selection));
  assert.equal(result.outcome, "failed");
  assert.deepEqual(result.rows.map(row => [row.outcome, row.attempts]), [["passed", 1], ["failed", 2]]);
  assert.equal(result.attempts, 3);
  const folder = dirname(await studio.reportHtml(result.id));
  assert.equal(JSON.parse(await readFile(join(folder, "collection.json"), "utf8")).targets.length, 2);
  targets.push({ ...targets[0], suite: "Missing.json" });
  await writeFile(join(directory, file), JSON.stringify({ schemaVersion: 1, name: "Release", targets }));
  const incomplete = await runStudioGroup(await studio.groupTarget(selection));
  assert.equal(incomplete.outcome, "invalid");
  assert.match(incomplete.issues.join(" "), /Missing.json/);
  assert.equal(incomplete.reportSaved, true);
  const cancelled = await runStudioGroup(await studio.groupTarget(selection), AbortSignal.abort());
  assert.deepEqual([cancelled.outcome, cancelled.total, cancelled.issues.length, cancelled.reportSaved], ["cancelled", 0, 3, true]);
}));

test("Studio saves a new collection only after its suites and profiles resolve", () => fixture(async (root, studio) => {
  const targets = ["healthy", "broken"].map(profile => ({ suite: suite.filename, browser: suite.browser, profile, tags: ["smoke"] }));
  const input = { name: "Compare versions", parallel: 2, targets };
  await assert.rejects(studio.createCollection({ ...input, name: "../Compare" }), /collection name/);
  await assert.rejects(studio.createCollection({ ...input, targets: [{ ...targets[0], profile: "absent" }] }));
  await assert.rejects(studio.createCollection({ ...input, targets: [{ ...targets[0], suite: "absent.json" }] }));
  await assert.rejects(studio.createCollection({ ...input, parallel: 0 }), /parallel/);
  assert.ok((await studio.listGroups()).every(group => group.kind === "suite"));
  const created = await studio.createCollection(input);
  await assert.rejects(studio.createCollection(input), /already exists/);
  const data = await readFile(join(root, "Test Suite Collections", created.filename), "utf8");
  assert.deepEqual(JSON.parse(data), { schemaVersion: 1, ...input });
  const result = await runStudioGroup(await studio.groupTarget({ kind: "collection", filename: created.filename }));
  assert.deepEqual([result.total, result.attempts, result.outcome], [6, 6, "failed"]);
  assert.deepEqual(result.rows.filter(row => row.outcome === "failed").map(row => row.target), ["Windows settings.json / broken / Windows"]);
}));

test("large suite previews retain late failures while reports keep all data rows", () => fixture(async (root, studio) => {
  await mkdir(join(root, "Data Files"));
  const input = Array.from({ length: 101 }, (_, index) => ({ name: index === 100 ? "Incorrect" : "Original" }));
  await writeFile(join(root, "Data Files", "teams.json"), JSON.stringify(input));
  await writeFile(join(root, "Test Cases", "Read.ts"),
    'export default async function read(web, vars) { await web.windows.verifyText("currentName", vars.name); }');
  await writeFile(join(root, "Test Suites", "Read.json"), JSON.stringify({ schemaVersion: 1, name: "Read",
    tests: [{ test: "Read.ts", data: { file: "teams.json", bindings: { name: "name" } } }] }));
  const target = await studio.groupTarget({ ...suite, filename: "Read.json", parallel: 4 });
  const result = await runStudioGroup(target);
  assert.deepEqual([result.total, result.rows.length, result.attempts], [101, 100, 101]);
  assert.equal(result.rows.at(-1)?.row, 101);
  assert.equal(result.rows.at(-1)?.outcome, "failed");
  const folder = dirname(await studio.reportHtml(result.id));
  assert.equal(JSON.parse(await readFile(join(folder, "suite.json"), "utf8")).cases.length, 101);
}));

test("data previews expose only common column names and reject stale or invalid bindings on save", () => fixture(async (root, studio) => {
  assert.deepEqual(await studio.listDataFiles(), []);
  await mkdir(join(root, "Data Files"));
  const file = "names.json";
  const path = join(root, "Data Files", file);
  await writeFile(path, JSON.stringify([{ name: "Private A", extra: true }, { name: "Private B" }]));
  assert.deepEqual(await studio.listDataFiles(), [file]);
  assert.deepEqual(await studio.dataColumns(file), { columns: ["name"], count: 2 });
  await assert.rejects(studio.dataColumns("../project.studio.json"), /project folder/);
  const id = "Save display name.ts";
  const request = { name: "Team", tests: [id], retries: 0, tags: [], data: { [id]: { file, bindings: { displayName: "name" } } } };
  await writeFile(path, JSON.stringify([{ renamed: "New" }]));
  await assert.rejects(studio.createSuite(request), /Column name/);
  assert.ok((await studio.listGroups()).every(item => item.filename !== "Team.json"));
  await assert.rejects(studio.createSuite({ ...request, tests: ["Cancel changes.ts"] }), /selected test/);
}));

test("Studio previews a selected SQLite query, saves the source and reports the mismatched row", () => fixture(async (root, studio) => {
  const folder = join(root, "Data Files");
  await mkdir(folder);
  const database = "names.sqlite";
  const db = new DatabaseSync(join(folder, database));
  try {
    db.exec("CREATE TABLE profiles(name TEXT, team TEXT); INSERT INTO profiles VALUES ('Original','QA'),('Ignored','Dev'),('Wrong','QA')");
  } finally { db.close(); }
  const source = { file: "profiles.query.json", source: "sqlite" } as const;
  const path = join(folder, source.file);
  const query = "SELECT name AS expected FROM profiles WHERE team = ? ORDER BY rowid";
  await writeFile(path, JSON.stringify({ database, query, parameters: ["QA"] }));
  assert.deepEqual(await studio.listDataFiles(), [source.file]);
  await assert.rejects(studio.dataColumns(source.file), /array of rows/);
  assert.deepEqual(await studio.dataColumns(source), { columns: ["expected"], count: 2 });
  const id = "Verify SQLite.ts";
  await writeFile(join(root, "Test Cases", id),
    'export default async function read(web) { await web.windows.verifyText("currentName", web.inputText("displayName")); }');
  const input = { name: "From SQL", tests: [id], retries: 0, tags: [],
    data: { [id]: { ...source, bindings: { displayName: "expected" } } } };
  const saved = await studio.createSuite(input);
  const report = await runStudioGroup(await studio.groupTarget({ ...suite, filename: saved.filename }));
  assert.deepEqual(report.rows.map(row => [row.row, row.outcome]), [[1, "passed"], [2, "failed"]]);
  assert.deepEqual([report.rows[1].expected, report.rows[1].actual], ["Wrong", "Original"]);
  await writeFile(path, JSON.stringify({ database, query: "DELETE FROM profiles" }));
  await assert.rejects(studio.dataColumns(source), /SELECT/);
  await assert.rejects(studio.createSuite({ ...input, name: "Refused" }), /SELECT/);
  assert.ok((await studio.listGroups()).every(choice => choice.filename !== "Refused.json"));
}));

test("Excel selection validates file, sheet and reader availability before publishing a suite", () => fixture(async (root, studio) => {
  const folder = join(root, "Data Files");
  await mkdir(folder);
  const file = "profiles.xlsx";
  await cp(join(sample, "..", "android", "Data Files", file), join(folder, file));
  assert.deepEqual(await studio.listDataFiles(), [file]);
  await assert.rejects(studio.dataColumns({ file, sheet: " " }), /worksheet name/);
  await assert.rejects(studio.dataColumns({ file, source: "sqlite" }), /Excel data/);
  await assert.rejects(studio.dataColumns({ file: "../profiles.xlsx" }), /project folder/);
  const python = process.env.STUDIO_PYTHON;
  try {
    process.env.STUDIO_PYTHON = join(root, "missing-python");
    const id = "Save display name.ts";
    const data = { [id]: { file, sheet: "Profiles", bindings: { displayName: "Display name" } } };
    await assert.rejects(studio.dataColumns(file), /Excel requires Python/);
    await assert.rejects(studio.createSuite({ name: "Workbook", tags: [], tests: [id], retries: 0, data }), /Excel requires Python/);
    assert.ok((await studio.listGroups()).every(choice => choice.filename !== "Workbook.json"));
  } finally {
    if (python === undefined) delete process.env.STUDIO_PYTHON;
    else process.env.STUDIO_PYTHON = python;
  }
}));

test("an unavailable Reports folder preserves the failed suite verdict and never replaces the file", () => fixture(async (root, studio) => {
  const file = join(root, "Reports");
  await writeFile(file, "keep this file", { flag: "wx" });
  const result = await runStudioGroup(await studio.groupTarget({ ...suite, profile: "broken", evidence: true }));
  assert.deepEqual([result.outcome, result.total, result.reportSaved], ["failed", 3, false]);
  assert.equal(result.rows.find(row => row.outcome === "failed")?.actual, "Original");
  assert.equal(await readFile(file, "utf8"), "keep this file");
}));

test("Studio distinguishes cancelled, empty and invalid suite requests and owns the target path", () => fixture(async (root, studio) => {
  const request = { ...suite, root: "..", demo: false };
  const target = await studio.groupTarget(request);
  assert.equal(target.root, root);
  assert.equal(target.demo, true);
  const cancelled = await runStudioGroup(target, AbortSignal.abort());
  assert.deepEqual([cancelled.outcome, cancelled.total, cancelled.reportSaved], ["cancelled", 0, true]);
  const empty = await runStudioGroup(await studio.groupTarget({ ...suite, tag: "absent" }));
  assert.deepEqual([empty.outcome, empty.attempts, empty.reportSaved], ["no-tests", 0, true]);
  assert.match(empty.issues.join(" "), /absent/);
  await assert.rejects(studio.groupTarget({ ...suite, filename: "../project.studio.json" }), /project folder/);
  await assert.rejects(studio.groupTarget({ ...suite, parallel: 9 }), /parallel count/);
  await assert.rejects(studio.groupTarget({ ...suite, profile: "../other" }), /profile/);
}));
