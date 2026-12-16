import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readTestCase } from "../core/test-case.ts";
import type { Result } from "../core/model.ts";
import { writeReports } from "../reporter/report.ts";
import { runStudioTest, savedReportHtml } from "./run-case.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const fixture = fileURLToPath(new URL("../../fixtures/android/", import.meta.url));
const runs = fileURLToPath(new URL("../../runs/", import.meta.url));

async function project() {
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "studio-report-"));
  const id = "About and back.ts";
  for (const folder of ["Test Cases", "Object Repository", "Profiles"]) await mkdir(join(root, folder));
  for (const file of ["project.studio.json", "Test Cases/" + id, "Profiles/healthy.json", "Object Repository/about.json", "Object Repository/version.json"]) {
    await copyFile(join(fixture, file), join(root, file));
  }
  const { revision } = await readTestCase(root, id);
  return { id, revision, root, profile: "healthy", browser: "chromium" as const, demo: true };
}

test("the desktop worker service retains a complete, reopenable report for each run", async () => {
  const target = await project();
  try {
    const result = await runStudioTest(target);
    assert.equal(result.outcome, "passed");
    assert.equal(result.reportSaved, true);
    const html = await savedReportHtml(target.root, result.id);
    assert.deepEqual((await readdir(dirname(html))).sort(), ["junit.xml", "report.html", "result.json"]);
    assert.deepEqual(JSON.parse(await readFile(join(dirname(html), "result.json"), "utf8")).steps, JSON.parse(JSON.stringify(result.steps)));
    assert.match(await readFile(html, "utf8"), /Android: simulated fixture/);
    await assert.rejects(savedReportHtml(target.root, "../elsewhere"), /saved Studio run/);
    await rm(html);
    await assert.rejects(savedReportHtml(target.root, result.id), /no longer/);
  } finally { await rm(target.root, { recursive: true, force: true }); }
});

test("a read-only report destination preserves the playback outcome and reports the save failure", async () => {
  const target = await project();
  try {
    const path = join(target.root, "Reports");
    await writeFile(path, "existing file");
    const result = await runStudioTest(target);
    assert.equal(result.outcome, "passed");
    assert.equal(result.reportSaved, false);
    assert.equal(await readFile(path, "utf8"), "existing file");
  } finally { await rm(target.root, { recursive: true, force: true }); }
});

test("a failed desktop check keeps its expected value, observed value and source revision on disk", async () => {
  const target = await project();
  try {
    const path = join(target.root, "Test Cases", target.id);
    await writeFile(path, (await readFile(path, "utf8")).replace('"1.0"', '"2.0"'));
    const updated = await readTestCase(target.root, target.id);
    await assert.rejects(runStudioTest(target), /test changed on disk/);
    const result = await runStudioTest({ ...target, revision: updated.revision });
    assert.equal(result.outcome, "failed");
    assert.equal(result.reportSaved, true);
    const folder = dirname(await savedReportHtml(target.root, result.id));
    const saved: Result = JSON.parse(await readFile(join(folder, "result.json"), "utf8"));
    assert.deepEqual(saved.source, { file: target.id, sha256: updated.revision });
    assert.equal(saved.steps.at(-1)?.expected, "2.0");
    assert.equal(saved.steps.at(-1)?.actual, "1.0");
    assert.match(await readFile(join(folder, "report.html"), "utf8"), /href="#case-0-attempt-0"/);
  } finally { await rm(target.root, { recursive: true, force: true }); }
});

test("report publication rolls back a rendering failure and retains exactly one concurrent result", async () => {
  const target = await project();
  try {
    const result = await runStudioTest(target);
    const output = join(target.root, "artifacts");
    await assert.rejects(writeReports({ ...result, steps: null } as unknown as Result, output));
    assert.deepEqual(await readdir(output), []);
    const writes = await Promise.allSettled([writeReports(result, output), writeReports(result, output)]);
    assert.equal(writes.filter(entry => entry.status === "fulfilled").length, 1);
    assert.deepEqual(await readdir(output), [result.id]);
    assert.equal(JSON.parse(await readFile(join(output, result.id, "result.json"), "utf8")).id, result.id);
    await assert.rejects(writeReports({ ...result, id: "../invalid" }, output), /Invalid run report ID/);
  } finally { await rm(target.root, { recursive: true, force: true }); }
});
