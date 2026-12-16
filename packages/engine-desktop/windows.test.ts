import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { readProject } from "../core/project.ts";
import { parseWindowsTarget } from "../core/windows.ts";
import type { Result } from "../core/model.ts";
import { createSteps } from "../keywords/steps.ts";
import { makeWindows } from "../keywords/windows.ts";
import { windowsFixture } from "../../fixtures/windows/fixture.ts";
import { connectWindows, openWindows, reference, visible, windowsOptions } from "./windows.ts";
import { inspectWindows, inspectControls, startWindowsSpy } from "./spy.ts";
import { runSuite } from "../runner/suite.ts";
import { runTest } from "../runner/run.ts";
import { renderHtml, renderJUnit, writeReports } from "../reporter/report.ts";
import { readRunHistory } from "../studio/history.ts";
import { saveSetting } from "../studio/project-settings.ts";
import { acceptsArgumentCount, isKeyword } from "../studio/keyword-signatures.ts";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const base = fileURLToPath(new URL("../../fixtures/windows/", import.meta.url));
const manifest = join(base, "project.studio.json");
const runs = fileURLToPath(new URL("../../runs/", import.meta.url));
const project = await readProject(manifest, "healthy");
const app = project.profile.windows!;
const connect = windowsFixture(project.profile.baseUrl);
async function inTemp(work: (path: string) => Promise<void>) {
  await mkdir(runs, { recursive: true });
  const path = await mkdtemp(join(runs, "windows-test-"));
  try { await work(path); } finally { await rm(path, { recursive: true, force: true }); }
}
function log(): Result { return { id:"test", schemaVersion:1, startedAt:"", test:"Windows", profile:"test", browser:"none", outcome:"blocked", steps:[] }; }

test("the Windows profile retains its application and Appium configuration without retrying commands", async () => {
  const win = parseWindowsTarget({ serverUrl: "https://qa.test:4723/wd/hub", app: "C:\\QA\\StudioSettings.exe" });
  const options = windowsOptions(win, 250);
  assert.deepEqual(options.capabilities, { platformName: "Windows", "appium:automationName": "Windows", "appium:app": win.app });
  assert.deepEqual([options.port, options.path, options.connectionRetryCount], [4723, "/wd/hub", 0]);
  for (const target of [{ ...win, app: "Root" }, { ...win, serverUrl: "https://name:pw@test" }, { ...win, app: "" }]) assert.throws(() => parseWindowsTarget(target));
  await assert.rejects(connectWindows(app, 200), /demo mode/);
  await assert.rejects(connect({ ...app, app:"Other" }, 200), /bundled/);
});

test("Windows suites keep independent state and surface the lost write in JUnit, HTML and history", () => inTemp(async path => {
  for (const profile of ["healthy", "broken"]) {
    const suite = await runSuite({ manifest, filename: "Windows settings.json", profile, browser:"chromium", parallel:3, demo:true });
    assert.deepEqual(suite.cases.map(c => c.outcome), [profile === "healthy" ? "passed" : "failed", "passed", "passed"]);
    assert.ok(suite.cases.every(c => c.attempts[0].windows === "fixture" && c.attempts[0].browser === "none"));
    assert.match(renderHtml(suite), /Windows: simulated fixture/);
    assert.match(renderJUnit(suite), new RegExp('tests="3" failures="' + (profile === "healthy" ? 0 : 1) + '" errors="0"'));
    if (profile === "broken") {
      const row = suite.cases[0].attempts[0].steps.at(-1)!;
      assert.deepEqual([row.action, row.expected, row.actual], ["windows.verifyText", "Team QA", "Original"]);
    }
    await writeReports(suite, path);
  }
  const history = await readRunHistory(path);
  assert.equal(history.runs.length, 2);
  assert.ok(history.runs.every(run => run.cases.every(c => c.environment === "Windows / fixture")));
}));

test("Spy selections save to the project repository and replay through the normal runner", () => inTemp(async path => {
  const spy = await inspectWindows(project, true);
  assert.deepEqual(spy.rows.map(r => r.depth), [0,1,2,2,2]);
  assert.ok(spy.simulated && !spy.truncated);
  const choice = spy.rows.find(r => r.locator?.value === "settings")!.locator!;
  await mkdir(join(path, "Profiles"));
  await mkdir(join(path, "Object Repository"));
  await copyFile(manifest, join(path, "project.studio.json"));
  await copyFile(join(base, "Profiles", "healthy.json"), join(path, "Profiles", "healthy.json"));
  const saved = await saveSetting(path, "object", "home/open", { platform:"windows", ...choice }, null);
  await assert.rejects(saveSetting(path, "object", saved.id, {platform:"windows", ...choice}, null), /already exists/);
  const updated = await readProject(join(path, "project.studio.json"), "healthy");
  assert.deepEqual(updated.windowsObjects?.[saved.id], choice);
  const result = await runTest({ project:updated, profileName:"healthy", scriptFile:"saved.ts", browserName:"chromium", demo:true,
    script: async ctx => { await ctx.windows.verifyVisible(saved.id); } });
  assert.equal(result.outcome, "passed");
  assert.equal(result.steps[0].target, saved.id);
}));

test("Windows Spy suppresses protected names, skips their descendants and refuses duplicate locators", async () => {
  const driver = await connect(app, 100);
  const seen: string[] = [];
  const inspected = await inspectControls({ ...driver,
    getElementAttribute: async (id, key) => {
      seen.push(id + "/" + key);
      if (id === "home" && key === "IsPassword") return "True";
      return driver.getElementAttribute(id, key);
    }, findElements: async (using, value) => {
      const found = await driver.findElements(using, value);
      return value === "home" ? [...found,...found] : found;
    } }, new AbortController().signal);
  assert.deepEqual(inspected.rows.map(r => r.type), ["Window","Pane"]);
  assert.equal(inspected.rows[1].locator, undefined);
  assert.ok(!seen.includes("home/Name"));
  const limited = await inspectControls(driver, new AbortController().signal, 2);
  assert.equal(limited.rows.length, 2);
  assert.equal(limited.truncated, true);
  await driver.deleteSession();
});

test("the live Spy navigates, refreshes and saves a nested locator from the same window", async () => {
  const spy = await startWindowsSpy(project, true);
  try {
    const home = await spy.inspect();
    const settings = home.rows.findIndex(r => r.locator?.value === "settings");
    const editor = await spy.click(home.snapshot, settings);
    assert.ok(editor.rows.some(r => r.locator?.value === "displayName"));
    await assert.rejects(spy.locator(home.snapshot, settings), /Refresh/);
    const refreshed = await spy.inspect();
    const field = refreshed.rows.findIndex(r => r.locator?.value === "displayName");
    assert.deepEqual(await spy.locator(refreshed.snapshot, field), { kind:"automationId", value:"displayName" });
    await assert.rejects(spy.locator(editor.snapshot, field), /Refresh/);
  } finally { await spy.close(); }
  await assert.rejects(spy.inspect(), /reopen/);
});

test("a startup cancellation joins the opened Windows session without issuing a late click", async () => {
  const controller = new AbortController();
  const deferred = Promise.withResolvers<Awaited<ReturnType<typeof connect>>>();
  const driver = await connect(app, 100);
  let clicks = 0, closed = 0;
  const adapter = makeWindows(project, createSteps(log(), controller.signal, () => []), controller.signal, () => deferred.promise);
  const pending = adapter.windows.click("settings");
  controller.abort();
  const stopping = adapter.close();
  deferred.resolve({ ...driver, elementClick: async () => { clicks++; }, deleteSession: async () => { closed++; } });
  await assert.rejects(pending);
  await stopping;
  assert.deepEqual([clicks,closed], [0,1]);
});

test("ambiguous and malformed Windows matches never cause a click", async () => {
  const driver = await connect(app, 100);
  const signal = new AbortController().signal;
  await assert.rejects(visible({...driver, findElements: async () => [{},{}]}, {kind:"name",value:"Settings"}, signal), /multiple/);
  assert.throws(() => reference({}), /invalid element/);
  assert.equal(await visible(driver, {kind:"name",value:"Settings"}, signal), "settings");
  await driver.deleteSession();
});

test("a late Windows reply cannot overwrite a failed comparison or send input after cancellation", async () => {
  const recorder = log();
  const controller = new AbortController();
  const fixture = await connect(app, 100);
  const late = Promise.withResolvers<string>();
  let calls = 0, sent = 0;
  const adapter = makeWindows({ ...project, profile: {...project.profile, timeoutMs:140} }, createSteps(recorder, controller.signal, () => []),
    controller.signal, async () => ({...fixture, getElementText: async () => ++calls === 1 ? "Old" : late.promise,
      elementSendKeys: async () => {sent++;} }));
  const keepAlive = delay(240).then(() => late.resolve("Expected"));
  await assert.rejects(adapter.windows.verifyText("currentName","Expected"), /differed/);
  await keepAlive;
  controller.abort();
  await assert.rejects(adapter.windows.setText("displayName","Late"));
  await adapter.close();
  assert.equal(recorder.steps[0].actual, "Old");
  assert.equal(sent, 0);
});

test("a desktop reservation survives overlapping starts and releases after failed start or cleanup", async () => {
  await assert.rejects(openWindows(app, 100, async () => { throw Error("startup"); }, false), /startup/);
  let closes = 0;
  const session = await openWindows(app, 100, async () => ({ ...await connect(app, 100), deleteSession: async () => { closes++; throw Error("cleanup"); } }), false);
  await assert.rejects(openWindows(app,100,connect,false), /already using/);
  await Promise.all([assert.rejects(session.close(), /cleanup/), assert.rejects(session.close(), /cleanup/)]);
  assert.equal(closes,1);
  await (await openWindows(app,100,connect,false)).close();
});

test("all Windows actions are available in Manual and the portable author declaration", async () => {
  const decl = await readFile(new URL("../core/test-api.d.ts", import.meta.url), "utf8");
  for (const [key,n] of [["windows.click",1],["windows.setText",2],["windows.verifyText",2],["windows.verifyVisible",1]] as const) {
    assert.ok(isKeyword(key) && acceptsArgumentCount(key,n));
    assert.ok(decl.includes(key.slice(8)+"("));
  }
});

