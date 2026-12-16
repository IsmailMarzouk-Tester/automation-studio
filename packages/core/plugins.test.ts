import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readProject } from "./project.ts";
import { pluginIds, locatePluginKeyword, readPluginKeywords } from "./plugins.ts";
import { runTest } from "../runner/run.ts";
import type { TestScript } from "./model.ts";
import pluginCase from "../../fixtures/plugin/Test Cases/Save with plugin.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const fixture = fileURLToPath(new URL("../../fixtures/plugin/", import.meta.url));
const runs = fileURLToPath(new URL("../../runs/", import.meta.url));
const key = "account-checks/verify-saved-name";
const manifest = "project.studio.json";
async function sample(work: (root: string) => Promise<void>) {
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "plugin-check-"));
  try {
    for (const dir of ["Profiles", "Object Repository", "Plugins/account-checks"]) await mkdir(join(root, dir), { recursive: true });
    for (const file of [manifest, "Profiles/healthy.json", "Object Repository/name.json", "Object Repository/profile.json",
      "Object Repository/save.json", "Plugins/account-checks/plugin.json", "Plugins/account-checks/verify-saved-name.ts"]) {
      await copyFile(join(fixture, file), join(root, file));
    }
    await work(root);
  }
  finally { await rm(root, { recursive: true, force: true }); }
}
async function playback(root: string, profileName: string, script: TestScript = pluginCase) {
  const project = await readProject(join(root, manifest), profileName);
  return runTest({ project, profileName, script, scriptFile: join(root, "Test Cases", "Save with plugin.ts"),
    browserName: "chromium", demo: true, reportOutput: null });
}

test("the enabled plugin uses per-call inputs and reports the native check under its public keyword", async () => {
  const [healthy, broken] = await Promise.all(["healthy", "broken"].map(profile => playback(fixture, profile)));
  assert.equal(healthy.outcome, "passed");
  assert.equal(broken.outcome, "failed");
  assert.deepEqual(broken.steps.at(-1)?.keywordPath, [key]);
  assert.equal(broken.steps.at(-1)?.expected, "Team QA");
  assert.equal(broken.steps.at(-1)?.actual, "Original");
});

test("a disabled plugin stays unavailable and discovering an enabled plugin never executes its code", () => sample(async root => {
  const file = join(root, "Plugins", "account-checks", "verify-saved-name.ts");
  await writeFile(file, 'throw new Error("This file must only be loaded during playback");');
  const project = await readProject(join(root, manifest), "healthy");
  assert.deepEqual(Object.keys(project.pluginKeywords!), [key]);
  await writeFile(join(root, manifest), JSON.stringify({ schemaVersion: 1, name: "Disabled" }));
  const disabled = await playback(root, "healthy");
  assert.equal(disabled.outcome, "invalid");
  assert.match(disabled.reason!, /does not enable/);
}));

test("the plugin API rejects mismatched manifests, missing exports and invalid project paths", () => sample(async root => {
  const id = "account-checks";
  const path = join(root, "Plugins", id, "plugin.json");
  const original = JSON.parse(await readFile(path, "utf8"));
  for (const plugins of [["../elsewhere"], [id, id], [42], ["CON"], {}, null]) assert.throws(() => pluginIds(plugins));
  for (const change of [{ id: "other" }, { apiVersion: 2 }, { keywords: {} }, { keywords: { check: "../bad.ts" } },
    { keywords: { check: "file.d.ts" } }, { keywords: { check: "absent.ts" } }]) {
    await writeFile(path, JSON.stringify({ ...original, ...change }));
    await assert.rejects(readPluginKeywords(root, [id]), /plugin|Plugin/);
  }
  await assert.rejects(locatePluginKeyword(root, "account-checks/../bad"), /without a path/);
}));

test("plugin calls preserve project keywords and detect recursion even through a second export", () => sample(async root => {
  const folder = join(root, "Plugins", "account-checks");
  await mkdir(join(root, "Keywords"));
  await writeFile(join(root, "Keywords", "Save.ts"), 'export default async studio => studio.callKeyword("account-checks/verify-saved-name", { name: "Mixed" });');
  const mixed = await playback(root, "healthy", async studio => studio.callKeyword("Save"));
  assert.equal(mixed.outcome, "passed");
  assert.deepEqual(mixed.steps.at(-1)?.keywordPath, ["Save", key]);
  await writeFile(join(folder, "plugin.json"), JSON.stringify({ apiVersion: 1, id: "account-checks", keywords: {
    "verify-saved-name": "verify-saved-name.ts", alias: "verify-saved-name.ts" } }));
  await writeFile(join(folder, "verify-saved-name.ts"), 'export default async studio => studio.callKeyword("account-checks/alias");');
  const recursive = await playback(root, "healthy");
  assert.equal(recursive.outcome, "invalid");
  assert.match(recursive.reason!, /Recursive keyword call/);
}));
