import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AndroidRecording } from "../studio/android-recording.ts";
import { runStudioTest, StudioSession } from "../studio/session.ts";
import { readProject } from "../core/project.ts";
import { androidFixture } from "../../fixtures/android/fixture.ts";
import { connectAndroid } from "./android.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const root = fileURLToPath(new URL("../../fixtures/android/", import.meta.url));
const runs = fileURLToPath(new URL("../../runs/", import.meta.url));

test("Spy discovers, records, creates missing objects, and replays native steps in the Studio service", async () => {
  await mkdir(runs, { recursive: true });
  const temp = await mkdtemp(join(runs, "android-recorder-"));
  let recording: AndroidRecording | undefined;
  try {
    await cp(root, temp, { recursive: true });
    await unlink(join(temp, "Object Repository", "version.json"));
    const studio = new StudioSession();
    await studio.openProject(temp, true);
    recording = await AndroidRecording.start(temp, "healthy", true);
    const home = await recording.inspect();
    const about = home.elements.find(e => e.locator.value === "about")!;
    assert.equal((await recording.perform({ name: "tap", token: about.token })).steps, 1);
    await assert.rejects(recording.perform({ name: "tap", token: about.token }), /Refresh/);
    const version = (await recording.inspect()).elements[0];
    await assert.rejects(recording.perform({ name: "verifyText", token: version.token, text: "2.0" }), /expected text/);
    await recording.perform({ name: "verifyText", token: version.token, text: "1.0" });
    await recording.perform({ name: "back" });
    const replayed = (await recording.inspect()).elements.find(e => e.locator.value === "about")!;
    await recording.perform({ name: "verifyVisible", token: replayed.token });
    const repo = join(temp, "Object Repository");
    const before = await readdir(repo);
    await assert.rejects(recording.save("About and back"), /already exists/);
    assert.deepEqual(await readdir(repo), before);
    const saved = await recording.save("Recorded native navigation");
    assert.deepEqual([saved.createdObjects, saved.draft], [1, false]);
    await recording.close();
    const reopened = await studio.refreshProject();
    assert.equal(reopened.mobileObjects.length, 9);
    assert.ok((await studio.objectUses("about")).some(use => use.file.endsWith(saved.id)));
    const script = await studio.openCase(saved.id);
    assert.equal(script.view.rows.filter(row => row.kind === "keyword").length, 4);
    const result = await runStudioTest(await studio.runTarget({ id: saved.id, revision: script.revision, profile: "healthy", browser: "chromium" }));
    assert.deepEqual([result.outcome, result.browser, result.android], ["passed", "none", "fixture"]);
  } finally {
    await recording?.close();
    if (dirname(temp) === resolve(runs)) await rm(temp, { recursive: true, force: true });
  }
});

test("protected fields refuse typed data and recordings without assertions remain drafts", async () => {
  await mkdir(runs, { recursive: true });
  const temp = await mkdtemp(join(runs, "android-protected-"));
  let recording: AndroidRecording | undefined;
  try {
    await cp(root, temp, { recursive: true });
    const project = await readProject(join(temp, "project.studio.json"), "healthy");
    const driver = await androidFixture(project.profile.baseUrl)(project.profile.android!, 500);
    let deletes = 0;
    recording = await AndroidRecording.start(temp, "healthy", true, async () => ({
      ...driver, getElementAttribute: async (id, name) => {
        if (name === "password") return "true";
        if (name === "content-desc") throw new Error("Protected descriptions must not be read");
        if (name === "resource-id") return "test.studio.fixture:id/" + id;
        return driver.getElementAttribute(id, name);
      },
      deleteSession: async () => { deletes++; }
    }));
    const first = (await recording.inspect()).elements[0];
    assert.ok(first.protected);
    await assert.rejects(recording.perform({ name: "setText", token: first.token, text: "fake-private-input" }), /protected/);
    await assert.rejects(recording.save("Empty"), /Record a step/);
    await recording.perform({ name: "tap", token: first.token });
    const saved = await recording.save("Unverified draft");
    const source = await readFile(join(temp, "Test Cases", saved.id), "utf8");
    assert.ok(saved.draft && source.startsWith("// studio-recorded-draft"));
    assert.ok(!source.includes("fake-private-input"));
    await Promise.all([recording.close(), recording.close()]);
    assert.equal(deletes, 1);
    await assert.rejects(connectAndroid(project.profile.android!, 100), error => error instanceof Error && error.message.includes("--demo"));
  } finally {
    await recording?.close();
    if (dirname(temp) === resolve(runs)) await rm(temp, { recursive: true, force: true });
  }
});
