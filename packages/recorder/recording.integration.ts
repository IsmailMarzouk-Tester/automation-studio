import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { attachRecorder } from "./record.ts";
import { beginObjectSpy } from "./object-spy.ts";
import { launchBrowser } from "../engine-web/browser.ts";
import type { BrowserName } from "../engine-web/browser.ts";
import { readProject } from "../core/project.ts";
import { saveRecording } from "../studio/recording-files.ts";
import { RecordingSession } from "../studio/recording-session.ts";
import { runStudioTest, StudioSession } from "../studio/session.ts";
import { runSuite } from "../runner/suite.ts";
import { fixtureResponse } from "../../fixtures/profile/fixture.ts";

const manifest = fileURLToPath(new URL("../../fixtures/profile/project.studio.json", import.meta.url));
const runs = fileURLToPath(new URL("../../runs", import.meta.url));
const browserName = (process.env.STUDIO_TEST_BROWSER || "chromium") as BrowserName;

test("recording replays a real profile change, ignores paused input, and never records a password", { timeout: 90_000 }, async () => {
  const project = await readProject(manifest, "healthy");
  const browser = await launchBrowser(browserName);
  try {
    const context = await browser.newContext();
    await context.route("**/*", route => {
      const url = route.request().url();
      return new URL(url).origin === "https://studio-fixture.test" ? route.fulfill(fixtureResponse(url)) : route.abort();
    });
    const page = await context.newPage();
    const recording = await attachRecorder(page, project.profile.baseUrl, "/");
    await recording.pause();
    await page.getByLabel("Display name").fill("Ignore me");
    recording.resume();
    await page.getByLabel("Display name").fill("Draft");
    await page.getByLabel("Display name").fill("Recorded name");
    await page.getByRole("button", { name: "Save" }).click();
    const spy = await beginObjectSpy(page, project.profile.baseUrl);
    await page.getByLabel("Display name").click();
    const valueLocator = await spy.result();
    assert.deepEqual(valueLocator, { kind: "css", value: "#display-name" });
    assert.ok(valueLocator);
    await recording.verifyValue(valueLocator, "Recorded name");
    const draft = await recording.stop();
    assert.deepEqual(draft.steps.map(step => step.name), ["openBrowser", "setText", "click", "verifyValue"]);
    assert.equal(draft.steps[1]?.args[1], "Recorded name");
    assert.deepEqual(draft.issues, []);
    assert.ok(!draft.source.includes("Ignore me") && !draft.source.includes("Draft"));

    await mkdir(runs, { recursive: true });
    const workspace = await mkdtemp(join(runs, "recording-check-"));
    try {
      await cp(dirname(manifest), workspace, { recursive: true });
      const manifestCopy = join(workspace, "project.studio.json");
      const copiedProject = { ...await readProject(manifestCopy, "healthy"), root: workspace };
      const saved = await saveRecording(copiedProject, "Recorded Profile", draft);
      assert.equal(saved.createdObjects, 1);
      assert.equal(saved.draft, false);
      assert.match(saved.source, /WebUI\.click\("profile\/save"\)/);
      const studio = new StudioSession();
      assert.ok((await studio.openProject(workspace, true)).cases.includes(saved.id));
      const reopened = await studio.openCase(saved.id);
      const target = await studio.runTarget({
        id: saved.id, revision: reopened.revision, profile: "healthy", browser: browserName
      });
      const result = await runStudioTest(target);
      assert.equal(result.outcome, "passed", JSON.stringify(result));

      // A stale repository snapshot would propose a second locator. The rejected
      // test name must preserve the saved script and clean up that extra locator.
      const repository = join(workspace, "Object Repository");
      const before = await readdir(repository);
      await assert.rejects(saveRecording(copiedProject, "Recorded Profile", draft), /already exists/);
      assert.deepEqual(await readdir(repository), before);
      assert.equal(await readFile(join(workspace, "Test Cases", saved.id), "utf8"), saved.source);
      await assert.rejects(saveRecording(copiedProject, "../outside", draft), /valid test name/);
      assert.deepEqual(await readdir(repository), before);
    } finally {
      if (dirname(workspace) === runs) await rm(workspace, { recursive: true, force: true });
    }

    const cancelledSpy = await beginObjectSpy(page, project.profile.baseUrl);
    await page.keyboard.press("Escape");
    assert.equal(await cancelledSpy.result(), null);

    const login = await context.newPage();
    const loginRecording = await attachRecorder(login, project.profile.baseUrl, "/login");
    const placeholder = "test-secret-ffd83ab9";
    await login.getByLabel("Password").fill(placeholder);
    const protectedRecording = await loginRecording.stop();
    assert.deepEqual(protectedRecording.requiredSecrets, ["STUDIO_RECORDED_SECRET_1"]);
    assert.match(protectedRecording.source, /setEncryptedText/);
    assert.ok(!JSON.stringify(protectedRecording).includes(placeholder));
    assert.ok(protectedRecording.issues.some(issue => /verification/.test(issue)));
  } finally {
    await browser.close();
  }
});

test("Studio can retry a draft save under a different name after a collision", { timeout: 45_000 }, async () => {
  await mkdir(runs, { recursive: true });
  const workspace = await mkdtemp(join(runs, "recording-service-"));
  let recorder: RecordingSession | undefined;
  try {
    await cp(dirname(manifest), workspace, { recursive: true });
    const studio = new StudioSession();
    await studio.openProject(workspace, true);
    recorder = await RecordingSession.start(studio.recordTarget({ profile: "healthy", browser: browserName, path: "/" }), true);
    await recorder.pause(true);
    await recorder.page.getByLabel("Display name").fill("Not captured");
    await recorder.pause(false);
    await recorder.page.getByLabel("Display name").fill("Keep this capture");
    await assert.rejects(recorder.save("Save Profile"), /already exists/);
    const saved = await recorder.save("Unverified Display Name");
    assert.equal(saved.draft, true);
    assert.match(saved.source, /Keep this capture/);
    assert.ok(!saved.source.includes("Not captured"));
    assert.equal((await studio.openCase(saved.id)).revision, saved.revision);
    assert.ok(saved.issues.some(issue => /verification/.test(issue)));
    await writeFile(join(workspace, "Test Suites", "Draft Guard.json"), JSON.stringify({
      schemaVersion: 1, name: "Draft Guard", tests: [{ test: saved.id, tags: ["smoke"] }]
    }));
    const draftSuite = await runSuite({
      manifest: join(workspace, "project.studio.json"), browser: browserName, profile: "healthy",
      filename: "Draft Guard.json", parallel: 1, tags: ["smoke"], demo: true
    });
    assert.equal(draftSuite.outcome, "no-tests");
    assert.deepEqual(draftSuite.excludedDrafts, [saved.id]);
    assert.match(draftSuite.reason!, /No runnable suite tests/);
  } finally {
    await recorder?.discard();
    if (dirname(workspace) === runs) await rm(workspace, { recursive: true, force: true });
  }
});
