import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { readExcelSheet } from "./excel-data.ts";
import { parseSuite } from "./suite.ts";
import { StudioSession } from "../studio/session.ts";
import { runStudioGroup } from "../studio/run-group.ts";

const exec = promisify(execFile);
const fixture = fileURLToPath(new URL("../../fixtures/android/", import.meta.url));
const cli = fileURLToPath(new URL("../cli/cli.ts", import.meta.url));
const runs = fileURLToPath(new URL("../../runs/", import.meta.url));
const suiteName = "Excel profiles.json";
const book = join(fixture, "Data Files", "profiles.xlsx");

async function suite(root: string, profile: string, expectedCode: number, env = process.env) {
  const args = [cli, "suite", "--demo", "--project", join(root, "project.studio.json"), "--profile", profile,
    "--suite", suiteName, "--parallel", "3", "--output", runs];
  let output: string;
  try {
    const result = await exec(process.execPath, args, { env, encoding: "utf8" });
    assert.equal(expectedCode, 0);
    output = result.stdout;
  } catch (error) {
    const failed = error as Error & { code: number; stdout: string; stderr: string };
    assert.equal(failed.code, expectedCode, failed.stderr || failed.message);
    output = failed.stdout;
  }
  const filename = /Report: (.+)/.exec(output)?.[1]?.trim();
  assert.ok(filename, output);
  const report: Awaited<ReturnType<typeof import("./suite.ts").runSuite>> = JSON.parse(await readFile(filename, "utf8"));
  return { report, output, html: await readFile(join(dirname(filename), "report.html"), "utf8"),
    xml: await readFile(join(dirname(filename), "junit.xml"), "utf8") };
}

test("the CLI runs ten isolated workbook rows, reports physical rows and detects lost writes", async () => {
  const before = createHash("sha256").update(await readFile(book)).digest("hex");
  const green = await suite(fixture, "healthy", 0);
  assert.equal(green.report.outcome, "passed");
  assert.deepEqual(green.report.cases.map(c => c.excel?.row), [2,3,4,5,6,8,9,10,11,12]);
  assert.equal(new Set(green.report.cases.map(c => c.attempts[0].id)).size, 10);
  assert.ok(green.report.cases.every(c => c.excel?.sha256 === before));
  const script = await readFile(join(fixture, "Test Cases", "Profile persists.ts"));
  const revision = createHash("sha256").update(script).digest("hex");
  assert.ok(green.report.cases.every(c => c.attempts[0].source?.sha256 === revision));
  assert.ok(green.xml.includes(revision));
  assert.match(green.xml, /tests="10" failures="0" errors="0"/);
  const red = await suite(fixture, "broken", 1);
  assert.deepEqual(red.report.cases.map(c => c.outcome), ["passed", ...Array(9).fill("failed")]);
  const failed = red.report.cases[2].attempts[0].steps.at(-1);
  assert.equal(failed?.expected, "مستخدم تجريبي");
  assert.equal(failed?.actual, "Original");
  assert.match(red.xml, /tests="10" failures="9" errors="0"/);
  for (const text of [red.output, red.html, red.xml]) assert.match(text, /profiles.xlsx \/ Profiles \/ row 12/);
  assert.equal(createHash("sha256").update(await readFile(book)).digest("hex"), before);
});

test("Studio binds a specific worksheet, retaining physical row numbers in the suite preview", async () => {
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "excel-studio-"));
  try {
    await cp(fixture, root, { recursive: true });
    const studio = new StudioSession();
    await studio.openProject(root, true);
    const file = "profiles.xlsx";
    const id = "Profile persists.ts";
    const sheet = "Profiles";
    const preview = await studio.dataColumns({ file, sheet });
    assert.equal(preview.count, 10);
    assert.ok(preview.columns.includes("Display name"));
    assert.equal(preview.sheet, sheet);
    assert.equal((await studio.dataColumns({ file, sheet: "Single profile" })).count, 1);
    const saved = await studio.createSuite({ name: "Workbook", tests: [id], tags: [], retries: 0,
      data: { [id]: { file, sheet, bindings: { displayName: "Display name" } } } });
    const result = await runStudioGroup(await studio.groupTarget({ kind: "suite", filename: saved.filename,
      profile: "healthy", browser: "chromium", parallel: 3 }));
    assert.deepEqual([result.outcome, result.total, result.rows.at(-1)?.row], ["passed", 10, 12]);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 3 }); }
});

test("worksheet selection, invalid inputs, missing reader and cancellation have distinct outcomes", async () => {
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "excel-discovery-"));
  try {
    await cp(fixture, root, { recursive: true });
    const filename = join(root, "Test Suites", suiteName);
    const config = JSON.parse(await readFile(filename, "utf8"));
    const binding = config.tests[0].data;
    binding.sheet = "Single profile";
    await writeFile(filename, JSON.stringify(config));
    assert.equal((await suite(root, "healthy", 0)).report.cases[0].excel?.sheet, "Single profile");
    const blocked = await suite(root, "healthy", 3, { ...process.env, STUDIO_PYTHON: join(root, "missing-python") });
    assert.equal(blocked.report.outcome, "blocked");
    for (const [sheet, column, reason] of [["Missing", "Display name", /worksheet was not found/],
      ["Profiles", "Typo", /no column named Typo/]] as const) {
      binding.sheet = sheet;
      binding.bindings.displayName = column;
      await writeFile(filename, JSON.stringify(config));
      const invalid = await suite(root, "healthy", 2);
      assert.equal(invalid.report.cases.length, 0);
      assert.match(invalid.html, reason);
      assert.match(invalid.xml, /errors="1"/);
    }
    binding.file = "../profiles.xlsx";
    await writeFile(filename, JSON.stringify(config));
    assert.match((await suite(root, "healthy", 2)).report.reason!, /project folder/);
    binding.file = "names.csv";
    assert.throws(() => parseSuite(JSON.stringify(config)), /Excel/);
    await assert.rejects(readExcelSheet(book, "Profiles", AbortSignal.abort()), /cancelled/);
    const controller = new AbortController();
    const reading = readExcelSheet(book, "Profiles", controller.signal);
    controller.abort();
    await assert.rejects(reading, /cancelled/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("one suite binds the same variable from CSV, JSON, SQLite and Excel and keeps the source order", async () => {
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "all-data-formats-"));
  try {
    await cp(fixture, root, { recursive: true });
    const data = join(root, "Data Files");
    await writeFile(join(data, "Names.CSV"), "name\nCSV first\nCSV second\n");
    await writeFile(join(data, "Names.JSON"), JSON.stringify([{ name: "JSON first" }, { name: "JSON second" }]));
    const db = new DatabaseSync(join(data, "names.sqlite"));
    try {
      db.exec("CREATE TABLE profiles(name TEXT); INSERT INTO profiles VALUES ('SQL first'), ('SQL second')");
    } finally { db.close(); }
    await writeFile(join(data, "query.json"), JSON.stringify({ database: "names.sqlite", query: "SELECT name FROM profiles ORDER BY rowid" }));
    const cases = [
      { file: "Names.CSV", bindings: { displayName: "name" } },
      { file: "Names.JSON", bindings: { displayName: "name" } },
      { file: "query.json", source: "sqlite", bindings: { displayName: "name" } },
      { file: "profiles.xlsx", sheet: "Single profile", bindings: { displayName: "Display name" } }
    ];
    await writeFile(join(root, "Test Suites", suiteName), JSON.stringify({ schemaVersion: 1, name: "Four sources",
      tests: cases.map(binding => ({ test: "Profile persists.ts", data: binding })) }));
    const green = await suite(root, "healthy", 0);
    assert.deepEqual(green.report.cases.map(c => c.row), [1, 2, 1, 2, 1, 2, 1]);
    assert.deepEqual(green.report.cases.map(c => c.attempts[0].steps.at(-1)?.expected),
      ["CSV first", "CSV second", "JSON first", "JSON second", "SQL first", "SQL second", "Secondary sheet"]);
    assert.equal(new Set(green.report.cases.map(c => c.attempts[0].id)).size, 7);
  } finally { await rm(root, { recursive: true, force: true }); }
});
