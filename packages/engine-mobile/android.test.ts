import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { readProject } from "../core/project.ts";
import { parseAndroidTarget } from "../core/android.ts";
import { createSteps } from "../keywords/steps.ts";
import { makeMobile } from "../keywords/mobile.ts";
import { androidFixture } from "../../fixtures/android/fixture.ts";
import { androidOptions, elementKey, findVisible } from "./android.ts";
import { runSuite } from "../runner/suite.ts";
import { renderHtml, renderJUnit } from "../reporter/report.ts";
import type { Result } from "../core/model.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const manifest = fileURLToPath(new URL("../../fixtures/android/project.studio.json", import.meta.url));
const project = await readProject(manifest, "healthy");
const target = project.profile.android!;
const fixture = androidFixture(project.profile.baseUrl);

test("the standalone Android suite runs on Node without loading the editor compiler or browser", async () => {
  const runs = fileURLToPath(new URL("../../runs", import.meta.url));
  await mkdir(runs, { recursive: true });
  const output = await mkdtemp(join(runs, "android-standalone-"));
  try {
    const cli = fileURLToPath(new URL("../cli/cli.ts", import.meta.url));
    const env = { ...process.env, STUDIO_TYPESCRIPT_MODULE: join(output, "absent-compiler.js"), STUDIO_PLAYWRIGHT_MODULE: join(output, "absent-browser.mjs") };
    const args = [cli, "suite", "--demo", "--project", manifest, "--suite", "Android Journeys.json", "--output", output];
    const run = promisify(execFile);
    const { stdout } = await run(process.execPath, [...args, "--profile", "healthy"], { env });
    const file = stdout.split(/\r?\n/).find(line => line.startsWith("Report: "))!.slice(8);
    const result = JSON.parse(await readFile(file, "utf8"));
    assert.equal(result.outcome, "passed");
    assert.equal(result.cases.length, 3);
    await assert.rejects(run(process.execPath, [...args, "--profile", "broken"], { env }),
      (error: NodeJS.ErrnoException & { stdout?: string }) => Number(error.code) === 1 && !!error.stdout?.includes("failed Profile persists.ts"));
  } finally { if (dirname(output) === runs) await rm(output, { recursive: true, force: true }); }
});

test("Android journeys isolate attempts, report simulated execution and detect a lost write", async () => {
  for (const profile of ["healthy", "broken"]) {
    const suite = await runSuite({ manifest, filename: "Android Journeys.json", profile, browser: "chrome", demo: true, parallel: 3 });
    const runs = suite.cases.map(entry => entry.attempts[0]);
    assert.deepEqual(runs.map(r => r.outcome), [profile === "healthy" ? "passed" : "failed", "passed", "passed"]);
    assert.ok(runs.every(r => r.android === "fixture" && r.browser === "none"));
    assert.match(renderHtml(suite), /Android: simulated fixture/);
    assert.match(renderJUnit(suite), new RegExp('tests="3" failures="' + (profile === "broken" ? 1 : 0) + '" errors="0"'));
    if (profile === "broken") {
      const failure = runs[0].steps.at(-1)!;
      assert.deepEqual([failure.action, failure.expected, failure.actual], ["mobile.verifyText", "Studio QA", "Original"]);
    }
  }
});

test("Appium options preserve an explicit target and never reset or retry an action", () => {
  const options = androidOptions(parseAndroidTarget({ ...target, serverUrl: "https://example.test/wd/hub" }), 500);
  assert.equal(options.protocol, "https");
  assert.equal(options.port, 443);
  assert.equal(options.path, "/wd/hub");
  assert.equal(options.capabilities["appium:udid"], target.udid);
  assert.equal(options.capabilities["appium:noReset"], true);
  assert.equal(options.connectionRetryCount, 0);
  assert.throws(() => parseAndroidTarget({ ...target, udid: "" }), /UDID/);
  assert.throws(() => parseAndroidTarget({ ...target, serverUrl: "https://user@fixture.test" }), /credentials/);
});

test("locator lookup rejects ambiguity and malformed references and waits for a visible element", async () => {
  const driver = await fixture(target, 500);
  const spec = project.mobileObjects!.about;
  const signal = new AbortController().signal;
  await assert.rejects(findVisible({ ...driver, findElements: async () => [{}, {}] }, spec, performance.now() + 500, signal), /multiple/);
  await assert.rejects(findVisible({ ...driver, findElements: async () => [{}] }, spec, performance.now() + 500, signal), /invalid element/);
  let lookups = 0;
  const eventual = { ...driver, findElements: async () => ++lookups === 1 ? [] : [{ [elementKey]: "about" }] };
  assert.equal(await findVisible(eventual, spec, performance.now() + 500, signal), "about");
  await assert.rejects(findVisible(driver, project.mobileObjects!.name, performance.now() + 10, signal), /Timed out/);
});

test("a cancellation during startup releases the session and sends no late input", async () => {
  const result: Result = { schemaVersion: 1, startedAt: "", test: "cancel", profile: "healthy", browser: "none", steps: [], id: "test", outcome: "blocked" };
  const controller = new AbortController();
  const step = createSteps(result, controller.signal, () => []);
  const driver = await fixture(target, 500);
  const opening = Promise.withResolvers<typeof driver>();
  let closed = 0;
  let clicks = 0;
  const device = makeMobile(project, step, controller.signal, () => opening.promise);
  const pending = device.mobile.tap("about");
  controller.abort();
  const closing = device.close();
  opening.resolve({ ...driver, elementClick: async () => { clicks++; }, deleteSession: async () => { closed++; } });
  await assert.rejects(pending);
  await closing;
  assert.equal(clicks, 0);
  assert.equal(closed, 1);
});

test("Manual inserts native steps and preserves custom TypeScript beside them", async () => {
  const { analyzeScript, insertKeyword } = await import("../studio/script-view.ts");
  const source = "export default async function scenario(ctx) {\n  await ctx.helpers.tap('unrelated');\n}\n";
  const updated = insertKeyword(source, analyzeScript(source).revision, 1, "mobile.verifyText", ["name", "Studio QA"]);
  const rows = analyzeScript(updated).rows;
  assert.equal(rows[0].kind, "code");
  assert.ok(rows[1].kind === "keyword" && rows[1].name === "mobile.verifyText");
  assert.ok(updated.includes("await ctx.helpers.tap('unrelated');"));
});
