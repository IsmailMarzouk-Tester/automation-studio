import assert from "node:assert/strict";
import test from "node:test";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserName } from "../engine-web/browser.ts";
import type { TestScript } from "../core/model.ts";
import { readProject } from "../core/project.ts";
import { scriptRevision } from "../core/test-case.ts";
import { runTest } from "./run.ts";
import { webChecks } from "../studio/keyword-signatures.ts";
import { renderHtml } from "../reporter/report.ts";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const sample = new URL("../../fixtures/profile/", import.meta.url);
const manifest = fileURLToPath(new URL("project.studio.json", sample));
const browserName = (process.env.STUDIO_TEST_BROWSER || "chromium") as BrowserName;
const healthy = await readProject(manifest, "healthy");
const coverage = new Set<string>();

async function execute(filename: string, profileName = "healthy", evidenceOutput?: string) {
  const url = new URL("Test Cases/" + filename, sample);
  const { default: script } = await import(url.href);
  const project = profileName === "healthy" ? healthy : await readProject(manifest, profileName);
  const result = await runTest({ project, script, profileName, scriptFile: fileURLToPath(url), browserName, demo: true, evidenceOutput });
  if (result.outcome === "passed") {
    for (const step of result.steps) coverage.add(step.action);
  }
  return result;
}

function executeInline(script: TestScript, project = healthy, signal?: AbortSignal) {
  return runTest({ project, script, profileName: "healthy", scriptFile: "integration.ts", browserName, demo: true, signal });
}

test("listener verifications do not replace the test's assertions and cleanup preserves the primary failure", { timeout: 60_000 }, async () => {
  const runs = fileURLToPath(new URL("../../runs", import.meta.url));
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "test-listener-"));
  try {
    const folder = join(root, "Test Listeners");
    await mkdir(folder);
    await writeFile(join(folder, "Check.ts"), `export async function beforeTest({web}) {
      await web.openBrowser('/'); await web.verifyValue('profile/name', 'Original');
    }
    export function afterTest() { throw new Error('private-payload'); }`);
    const project = { ...healthy, root, listeners: ["Check.ts"] };
    const noCheck = await executeInline(async () => {}, project);
    assert.equal(noCheck.outcome, "invalid", JSON.stringify(noCheck));
    assert.equal(noCheck.reason, "The test has no verifications.");
    assert.equal(noCheck.listeners?.at(-1)?.outcome, "failed");
    const badCheck = await executeInline(async web => web.verifyValue("profile/name", "Incorrect"), project);
    assert.equal(badCheck.outcome, "failed");
    assert.equal(badCheck.steps.at(-1)?.expected, "Incorrect");
    assert.match(badCheck.reason ?? "", /actual value differed/);
    assert.match(badCheck.listeners?.at(-1)?.reason ?? "", /afterTest failed/);
    assert.doesNotMatch(JSON.stringify(badCheck), /private-payload/);
  } finally { if (dirname(root) === runs) await rm(root, { recursive: true, force: true }); }
});

test("five representative web tests pass and assert the page behavior", { timeout: 90_000 }, async () => {
  for (const filename of [
    "Save Profile.ts", "Sign In.ts", "Navigate Between Pages.ts",
    "Reject Invalid Sign In.ts", "Interact With Browser Controls.ts"
  ]) {
    const result = await execute(filename);
    assert.equal(result.outcome, "passed", JSON.stringify(result, null, 2));
  }
});

test("the same save test detects persistence failure after the success message", async () => {
  const result = await execute("Save Profile.ts", "broken");
  const failed = result.steps.at(-1);
  assert.equal(result.outcome, "failed");
  assert.equal(result.steps[3].status, "passed");
  assert.equal(failed?.action, "verifyValue");
  assert.equal(failed.expected, "Studio QA");
  assert.equal(failed.actual, "Original");
  assert.match(failed.reason ?? "", /differed from the expected value/);
});

test("the CLI publishes requested PNGs on a passing test without enabling tracing", { timeout: 60_000 }, async () => {
  const runs = fileURLToPath(new URL("../../runs", import.meta.url));
  await mkdir(runs, { recursive: true });
  const output = await mkdtemp(join(runs, "explicit-screenshots-"));
  try {
    const testFile = join(output, "Capture.ts");
    await writeFile(testFile, `export default async function capture(web) {
      await web.openBrowser("/");
      await web.takeScreenshot();
      await web.verifyValue("profile/name", "Original");
      await web.takeScreenshot();
    }`);
    const cli = fileURLToPath(new URL("../cli/cli.ts", import.meta.url));
    const { stdout } = await promisify(execFile)(process.execPath, [cli, "run", "--demo", "--project", manifest, "--test", testFile,
      "--browser", browserName, "--profile", "healthy", "--output", output]);
    const reportPath = stdout.split(/\r?\n/).find(line => line.startsWith("Report: "))!.slice(8);
    const run = JSON.parse(await readFile(reportPath, "utf8"));
    assert.equal(run.outcome, "passed");
    assert.deepEqual(run.evidence.files, ["step-2.png", "step-4.png"]);
    for (const step of run.steps) coverage.add(step.action);
    const html = await readFile(join(dirname(reportPath), "report.html"), "utf8");
    for (const name of run.evidence.files) {
      assert.ok(html.includes('href="../evidence/' + run.id + "/" + name + '"'));
      assert.equal((await readFile(join(output, "evidence", run.id, name))).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    }
    const blocked = await runTest({ project: healthy, scriptFile: testFile, profileName: "healthy", demo: true, browserName,
      reportOutput: testFile, script: async web => { await web.openBrowser("/"); await web.takeScreenshot(); await web.verifyTitle("Profile settings"); } });
    assert.equal(blocked.outcome, "blocked");
    assert.equal(blocked.steps[1].status, "failed");
  } finally { if (dirname(output) === runs) await rm(output, { recursive: true, force: true }); }
});

test("failed runs link a valid PNG and trace ZIP while encrypted input prevents retention", { timeout: 60_000 }, async () => {
  const runs = fileURLToPath(new URL("../../runs", import.meta.url));
  await mkdir(runs, { recursive: true });
  const output = await mkdtemp(join(runs, "failure-evidence-"));
  const reference = "STUDIO_CAPTURE_FIXTURE";
  const previous = process.env[reference];
  process.env[reference] = "Synthetic evidence-guard value";
  try {
    const result = await execute("Save Profile.ts", "broken", output);
    assert.equal(result.outcome, "failed");
    assert.deepEqual(result.evidence, { files: ["failure.png", "trace.zip"], issues: [] });
    const evidence = join(output, "evidence", result.id);
    const png = await readFile(join(evidence, "failure.png"));
    const zip = await readFile(join(evidence, "trace.zip"));
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(zip.subarray(0, 4).toString("hex"), "504b0304");
    assert.ok(renderHtml(result).includes(`href="../evidence/${result.id}/failure.png"`));
    assert.ok(renderHtml(result).includes(`href="../evidence/${result.id}/trace.zip"`));

    const protectedResult = await runTest({ project: healthy, profileName: "healthy", browserName, demo: true,
      scriptFile: "integration.ts", evidenceOutput: output, script: async web => {
        await web.openBrowser("/");
        await web.takeScreenshot();
        await web.setEncryptedText("profile/name", reference);
        await web.takeScreenshot();
        await web.verifyValue("profile/name", "Different value");
      }
    });
    assert.equal(protectedResult.outcome, "failed");
    assert.equal(protectedResult.steps.at(-1)?.actual, "[REDACTED]");
    assert.deepEqual(protectedResult.evidence?.files, []);
    assert.ok(protectedResult.evidence?.issues.some(issue => issue.includes("Step screenshots withheld")));
    assert.match(protectedResult.evidence?.issues[0] ?? "", /used encrypted input/);
    await assert.rejects(access(join(output, "evidence", protectedResult.id)), { code: "ENOENT" });
  } finally {
    if (previous === undefined) delete process.env[reference];
    else process.env[reference] = previous;
    if (dirname(output) === runs) await rm(output, { recursive: true, force: true });
  }
});

test("an ambiguous primary locator fails without clicking either match", async () => {
  const project = { ...healthy, objects: { ...healthy.objects, "profile/save": {
    ...healthy.objects["profile/save"], alternatives: [{ kind: "css" as const, value: "button:first-of-type" }]
  } } };
  const result = await executeInline(async web => {
    await web.openBrowser("/ambiguous");
    await web.click("profile/save");
  }, project);
  assert.equal(result.outcome, "failed");
  assert.match(result.steps.at(-1)?.reason ?? "", /multiple elements/);
  assert.equal(result.steps.at(-1)?.locatorFallback, undefined);
});

test("a layout-only change uses a reported locator proposal without modifying the repository", { timeout: 45_000 }, async () => {
  const repositoryFile = new URL("Object Repository/profile/styled-name.json", sample);
  const oldObject = await readFile(repositoryFile, "utf8");
  const result = await execute("Save Profile Across Layouts.ts", "restyled");
  assert.equal(result.outcome, "passed", JSON.stringify(result));
  assert.deepEqual(result.steps.filter(step => step.locatorFallback).map(step => step.action), ["setText", "verifyValue"]);
  assert.deepEqual(result.steps.at(-1)?.locatorFallback, {
    revision: scriptRevision(oldObject),
    primary: { kind: "css", value: "input#display-name" }, used: { kind: "label", value: "Display name" }
  });
  assert.match(renderHtml(result), /Locator proposal for review/);
  assert.equal(await readFile(repositoryFile, "utf8"), oldObject);
  const restyled = await readProject(manifest, "restyled");
  const notVisible = await executeInline(async web => {
    await web.openBrowser("/");
    await web.verifyElementNotVisible("profile/styled-name");
  }, restyled);
  assert.equal(notVisible.outcome, "failed");
  assert.equal(notVisible.steps.at(-1)?.action, "verifyElementNotVisible");
});

test("locator fallback does not hide three separate save defects", { timeout: 75_000 }, async () => {
  for (const [profile, action] of [["broken", "verifyValue"], ["wrong-status", "verifyText"], ["save-disabled", "click"]]) {
    const result = await execute("Save Profile Across Layouts.ts", profile);
    assert.equal(result.outcome, "failed", JSON.stringify(result));
    const failed = result.steps.at(-1);
    assert.ok(failed);
    assert.equal(failed.action, action);
    assert.equal(failed.locatorFallback, undefined);
    if (profile === "wrong-status") assert.equal(failed.actual, "Queued");
  }
});

test("an upload outside the test project fails before reading the file", async () => {
  const result = await executeInline(async web => {
    await web.openBrowser("/controls");
    await web.uploadFile("controls/attachment", "../outside.txt");
  });
  assert.equal(result.outcome, "invalid");
  assert.match(result.steps.at(-1)?.reason ?? "", /leaves the project/);
});

test("called cases receive scoped inputs and run in the caller's browser", async () => {
  const result = await executeInline(async (web, variables) => {
    await web.openBrowser("/");
    await web.callTestCase("Reusable/Update Name.ts", '{"displayName":"Nested name"}');
    assert.equal(variables.displayName, undefined);
    await web.verifyValue("profile/name", "Nested name");
  });
  assert.equal(result.outcome, "passed", JSON.stringify(result));
  assert.deepEqual(result.steps.find(step => step.action === "verifyValue")?.casePath,
    ["Reusable/Update Name.ts", "Reusable/Verify Name.ts"]);
  assert.equal(result.steps.at(-1)?.casePath, undefined);
});

test("recursive or escaping test calls stop without running the child", async () => {
  const result = await runTest({
    project: healthy, profileName: "healthy", browserName, demo: true,
    scriptFile: fileURLToPath(new URL("Test Cases/Reusable/Update Name.ts", sample)),
    script: async web => {
      await assert.rejects(web.callTestCase("../elsewhere.ts"), /inside the Test Cases folder/);
      await web.callTestCase("Reusable/Update Name.ts");
    }
  });
  assert.equal(result.outcome, "invalid");
  assert.match(result.reason ?? "", /Recursive test call/);
  assert.equal(result.steps.length, 2);
});

test("custom keyword calls reject path traversal and detect recursive calls", { timeout: 45_000 }, async () => {
  const runs = fileURLToPath(new URL("../../runs", import.meta.url));
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "keyword-guard-"));
  try {
    await mkdir(join(root, "Keywords"));
    await writeFile(join(root, "Keywords", "Recursive.ts"), "export default async web => web.callKeyword('Recursive');");
    const result = await executeInline(async web => {
      await assert.rejects(web.callKeyword("../outside"), /without a path/);
      await web.callKeyword("Recursive");
    }, { ...healthy, root });
    assert.equal(result.outcome, "invalid");
    assert.match(result.reason ?? "", /Recursive keyword call/);
    assert.deepEqual(result.steps.at(-1)?.keywordPath, ["Recursive"]);
  } finally { if (dirname(root) === runs) await rm(root, { recursive: true, force: true }); }
});

test("secret input is verified and never appears in the recorded values", async () => {
  const reference = "STUDIO_INTEGRATION_PLACEHOLDER";
  const prior = process.env[reference];
  const value = "synthetic-value-95c237d1";
  process.env[reference] = value;
  try {
    const result = await executeInline(async web => {
      await web.openBrowser("/");
      await web.setEncryptedText("profile/name", reference);
      await web.verifyValue("profile/name", value);
    });
    assert.equal(result.outcome, "passed");
    assert.equal(result.steps.at(-1)?.actual, "[REDACTED]");
    assert.ok(!JSON.stringify(result).includes(value));
    for (const step of result.steps) coverage.add(step.action);
  } finally {
    if (prior === undefined) delete process.env[reference];
    else process.env[reference] = prior;
  }
});

test("overall timeout returns a failure when the test promise never resolves", { timeout: 20_000 }, async () => {
  const project = { ...healthy, profile: { ...healthy.profile, runTimeoutMs: 4_000 } };
  let scriptStarted = false;
  const result = await executeInline(async () => {
    scriptStarted = true;
    await new Promise(() => {});
  }, project);
  assert.equal(scriptStarted, true);
  assert.equal(result.outcome, "failed");
  assert.match(result.reason ?? "", /run timeout/);
});

test("an already cancelled run returns without starting a browser", async () => {
  const controller = new AbortController();
  controller.abort();
  const result = await executeInline(async () => { assert.fail("Cancelled script was started"); }, healthy, controller.signal);
  assert.equal(result.outcome, "cancelled");
  assert.equal(result.steps.length, 0);
});

test("controls, selection, focus and popups run together on a real browser", { timeout: 60_000 }, async () => {
  const result = await execute("Inspect Form and Windows.ts");
  assert.equal(result.outcome, "passed", result.reason);
  assert.equal(result.steps.at(-1)?.actual, "Controls");
});

test("the passing fixtures exercise the original 54 commands and all extended web checks", () => {
  assert.deepEqual(Object.keys(webChecks).filter(action => !coverage.has(action)), []);
  assert.equal([...coverage].filter(action => !Object.hasOwn(webChecks, action)).length, 54, [...coverage].sort().join(", "));
});
