import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runSuite } from "./suite.ts";
import { runCollection } from "./suite-collection.ts";
import { writeReports } from "../reporter/report.ts";
import { readRunHistory, historyStats } from "../studio/history.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const fixture = fileURLToPath(new URL("../../fixtures/android/", import.meta.url));
const runs = fileURLToPath(new URL("../../runs/", import.meta.url));

async function copyFixture(source: string, destination: string) {
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const file = join(source, entry.name);
    const output = join(destination, entry.name);
    if (entry.isDirectory()) {
      await mkdir(output);
      await copyFixture(file, output);
    } else if (entry.isFile()) await copyFile(file, output);
  }
}

test("suite discovery publishes missing cases, malformed data bindings and listener failures on CLI", async () => {
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "diagnose-suite-"));
  try {
    await copyFixture(fixture, root);
    const manifest = join(root, "project.studio.json");
    const original = JSON.parse(await readFile(manifest, "utf8"));
    await mkdir(join(root, "Data Files"), { recursive: true });
    await writeFile(join(root, "Data Files", "empty.csv"), "name\n");
    await writeFile(join(root, "Data Files", "rows.json"), '[{"name":"fixture"}]');
    const regular = { test: "About and back.ts" };
    const entries = [{ test: "Missing.ts" }, { ...regular, data: { file: "empty.csv", bindings: { value: "name" } } },
      { ...regular, data: { file: "rows.json", bindings: { value: "typo" } } }, regular];
    const reasons = [/Missing\.ts/, /empty\.csv.*no rows/, /rows\.json.*missing typo/, /listener/i];
    for (const [index, entry] of entries.entries()) {
      if (index === 3) await writeFile(manifest, JSON.stringify({ ...original, listeners: ["Missing listener.ts"] }));
      const filename = "Diagnose.json";
      await writeFile(join(root, "Test Suites", filename), JSON.stringify({ schemaVersion: 1, name: "Discovery", retries: 2, tests: [regular, entry] }));
      const output = join(root, "output-" + index);
      const child = spawnSync(process.execPath, [fileURLToPath(new URL("../cli/cli.ts", import.meta.url)), "suite", "--project", manifest,
        "--suite", filename, "--profile", "healthy", "--demo", "--output", output], { encoding: "utf8", timeout: 15000 });
      assert.equal(child.status, 2, child.stderr);
      assert.match(child.stdout, /Report: /);
      const [id] = await readdir(output);
      const folder = join(output, id);
      const report = JSON.parse(await readFile(join(folder, "suite.json"), "utf8"));
      assert.equal(report.outcome, "invalid");
      assert.deepEqual(report.cases, []);
      assert.match(report.reason, reasons[index]);
      assert.match(await readFile(join(folder, "junit.xml"), "utf8"), /tests="1" failures="0" errors="1"/);
      assert.match(await readFile(join(folder, "report.html"), "utf8"), /<dt>Executed<\/dt><dd>0<\/dd>/);
      const stats = historyStats(await readRunHistory(output));
      assert.deepEqual([stats.executed, stats.attempts], [0, 0]);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a caught configuration or environment error preserves its verdict and stops retrying", async () => {
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "caught-error-"));
  try {
    await copyFixture(fileURLToPath(new URL("../../fixtures/windows/", import.meta.url)), root);
    const id = "Caught.ts";
    const filename = "Retry classification.json";
    await writeFile(join(root, "Test Suites", filename), JSON.stringify({ schemaVersion: 1, name: "Retry", retries: 2, tests: [{ test: id }] }));
    for (const [target, demo, expected] of [["missing-object", true, "invalid"], ["settings", false, "blocked"], ["currentName", true, "failed"]] as const) {
      const action = target === "currentName" ? 'await studio.windows.verifyText("currentName", "Different")' :
        'await studio.windows.verifyVisible(' + JSON.stringify(target) + ')';
      await writeFile(join(root, "Test Cases", id), 'export default async function caught(studio) { try { ' + action + '; } catch { /* cleanup */ } }');
      const result = await runSuite({ manifest: join(root, "project.studio.json"), filename, profile: "healthy", browser: "chromium", demo, parallel: 1 });
      assert.equal(result.outcome, expected);
      const attempts = result.cases[0].attempts;
      assert.equal(attempts.length, expected === "failed" ? 3 : 1);
      assert.equal(attempts[0].reason, attempts[0].steps[0].reason);
      assert.equal(attempts[0].steps[0].failureOutcome, expected);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a real suite retry stays flaky in JSON, JUnit, HTML and local history", async () => {
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "retry-history-"));
  try {
    await copyFixture(fixture, root);
    // This disposable service returns the old response once. Its module belongs only to this temporary project.
    await writeFile(join(root, "service.ts"), 'let calls = 0; export const response = () => ++calls === 1 ? "Old" : "Saved";');
    await writeFile(join(root, "Test Cases", "Sync.ts"), [
      'import { response } from "../service.ts";',
      'export default async function sync(studio) {',
      '  await studio.mobile.tap("profile");',
      '  await studio.mobile.setText("name", response());',
      '  await studio.mobile.verifyText("name", "Saved");',
      '}'
    ].join("\n"));
    const filename = "Transient sync.json";
    await writeFile(join(root, "Test Suites", filename), JSON.stringify({
      schemaVersion: 1, name: "Transient sync", retries: 1, tests: [{ test: "Sync.ts" }]
    }));
    const suite = await runSuite({ manifest: join(root, "project.studio.json"), filename, profile: "healthy", browser: "chromium", demo: true, parallel: 1 });
    assert.equal(suite.outcome, "flaky");
    assert.deepEqual(suite.cases[0].attempts.map(r => r.outcome), ["failed", "passed"]);
    const output = join(root, "Reports");
    await writeReports(suite, output);
    const dir = join(output, suite.id);
    const json = JSON.parse(await readFile(join(dir, "suite.json"), "utf8"));
    assert.equal(json.cases[0].attempts[0].steps.at(-1).actual, "Old");
    assert.match(await readFile(join(dir, "junit.xml"), "utf8"), /tests="1" failures="1"/);
    assert.match(await readFile(join(dir, "report.html"), "utf8"), /<dt>Flaky<\/dt><dd>1<\/dd>/);
    const stats = historyStats(await readRunHistory(output));
    assert.deepEqual([stats.executed, stats.attempts, stats.issues[0].flaky], [1, 2, 1]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("an empty selection creates CI reports with the reason and no executed attempts", async () => {
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "discovery-"));
  try {
    await copyFixture(fixture, root);
    const manifest = join(root, "project.studio.json");
    const input = { manifest, profile: "healthy", browser: "chromium" as const, parallel: 1, demo: true };
    const filename = "Android Journeys.json";
    const filtered = await runSuite({ ...input, filename, tags: ["missing"] });
    assert.equal(filtered.outcome, "no-tests");
    assert.deepEqual(filtered.cases, []);
    assert.equal(filtered.listeners, undefined);
    const output = await writeReports(filtered, root);
    assert.equal(JSON.parse(await readFile(output, "utf8")).outcome, "no-tests");
    const report = join(root, filtered.id);
    assert.match(await readFile(join(report, "junit.xml"), "utf8"), /failures="0" errors="1"/);
    assert.match(await readFile(join(report, "report.html"), "utf8"), /No suite tests matched the selected tags: missing/);
    const cancelled = await runSuite({ ...input, filename, tags: ["missing"], signal: AbortSignal.abort() });
    assert.equal(cancelled.outcome, "cancelled");
    const suiteFile = join(root, "Test Suites", "Empty.json");
    await writeFile(suiteFile, JSON.stringify({ name: "Empty", schemaVersion: 1, tests: [] }));
    assert.match((await runSuite({ ...input, filename: "Empty.json" })).reason!, /No tests are configured/);
    await writeFile(suiteFile, JSON.stringify({ name: "Malformed", schemaVersion: 1 }));
    await assert.rejects(runSuite({ ...input, filename: "Empty.json" }), /Suite requires/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a passing collection target cannot conceal a target with zero matching tests", async () => {
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "discovery-matrix-"));
  try {
    await copyFixture(fixture, root);
    const folder = join(root, "Test Suite Collections");
    await mkdir(folder);
    const target = { suite: "Android Journeys.json", profile: "healthy", browser: "chromium" };
    const collection = { schemaVersion: 1, name: "Fixture coverage", parallel: 1, targets: [target, { ...target, tags: ["missing"] }] };
    const filename = "Coverage.json";
    await writeFile(join(folder, filename), JSON.stringify(collection));
    const result = await runCollection({ manifest: join(root, "project.studio.json"), filename, demo: true });
    assert.deepEqual(result.targets.map(item => item.outcome), ["passed", "no-tests"]);
    assert.equal(result.outcome, "no-tests");
    const report = await writeReports(result, root);
    assert.equal(JSON.parse(await readFile(report, "utf8")).targets[0].report.cases.length, 3);
    assert.match(await readFile(join(root, result.id, "junit.xml"), "utf8"), /tests="4" failures="0" errors="1"/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
