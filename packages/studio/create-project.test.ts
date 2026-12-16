import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type * as TS from "typescript";
import { StudioSession } from "./session.ts";
import { objectReferences } from "./script-view.ts";
import { reopenBuffer, untouched } from "./editor-tabs.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const runs = fileURLToPath(new URL("../../runs", import.meta.url));
const base = "https://studio-fixture.test/healthy";

async function fixture(work: (dir: string) => Promise<void>) {
  await mkdir(runs, { recursive: true });
  const dir = await mkdtemp(join(runs, "new-project-"));
  try { await work(dir); }
  finally { if (dirname(dir) === runs) await rm(dir, { recursive: true, force: true }); }
}

test("creating a project refuses invalid URLs, existing folders and conflicting simultaneous creates", async () => {
  await fixture(async parent => {
    const session = new StudioSession();
    await assert.rejects(session.newProject(parent, "../other", base), /folder name/);
    await assert.rejects(session.newProject(parent, "Invalid", "file:///bad"), /HTTP/);
    assert.deepEqual(await readdir(parent), []);
    const created = await Promise.allSettled([session.newProject(parent, "Team QA", base), new StudioSession().newProject(parent, "Team QA", base)]);
    assert.equal(created.filter(row => row.status === "fulfilled").length, 1);
    const root = join(parent, "Team QA");
    const existing = await session.openProject(root);
    assert.deepEqual(existing.profiles, ["default"]);
    assert.deepEqual(existing.cases, []);
    const manifest = join(root, "project.studio.json");
    const before = await readFile(manifest, "utf8");
    await assert.rejects(session.newProject(parent, "Team QA", base), /already exists/);
    assert.equal(await readFile(manifest, "utf8"), before);
    assert.equal((await session.newCase("First")).id, "First.ts");
    await assert.rejects(session.newCase("First"), /already exists/);
  });
});

test("new and earlier portable test declarations compile together under strict TypeScript", async () => {
  await fixture(async parent => {
    const session = new StudioSession();
    await session.newProject(parent, "Portable", base);
    const root = join(parent, "Portable");
    const include = join(root, "Include", "studio");
    await mkdir(include);
    for (const version of ["v1", "v2", "v3", "v4", "v5", "v6", "v7"]) {
      const file = "test-api-" + version + ".d.ts";
      const old = await readFile(new URL("../core/" + file, import.meta.url), "utf8");
      await writeFile(join(include, file), old);
      await writeFile(join(root, "Test Cases", version + ".ts"),
        'import type { TestContext } from "../Include/studio/' + file + '";\n' +
        'export default async function oldCase(web: TestContext) { await web.verifyTitle("Profile settings"); }\n');
    }
    const created = await session.newCase("QA workflow");
    let view = await session.edit(created.source, created.revision, { kind: "insert", before: 0, name: "verifyTitle", args: ["Profile settings"] });
    view = await session.edit(view.source, view.view.revision, { kind: "insert", before: 1, name: "ws.verifyStatusCode", args: [200] });
    view = await session.edit(view.source, view.view.revision, { kind: "insert", before: 2, name: "mobile.verifyVisible", args: ["about"] });
    view = await session.edit(view.source, view.view.revision, { kind: "insert", before: 3, name: "takeScreenshot", args: [] });
    view = await session.edit(view.source, view.view.revision, { kind: "insert", before: 4, name: "verifyElementDisabled", args: ["save"] });
    await session.saveCase(created.id, view.source, created.revision);
    const legacy = await session.openCase("v3.ts");
    const upgraded = await session.edit(legacy.source, legacy.revision, { kind: "insert", before: 0, name: "verifyElementEditable", args: ["note"] });
    assert.match(upgraded.source, /test-api-v8\.d\.ts/);
    await session.saveCase(legacy.id, upgraded.source, legacy.revision);
    const previous = await session.openCase("v4.ts");
    const withText = await session.edit(previous.source, previous.revision, { kind: "insert", before: 0, name: "verifyTextContains", args: ["save", "Saved"] });
    assert.match(withText.source, /test-api-v8\.d\.ts/);
    await session.saveCase(previous.id, withText.source, previous.revision);
    const v5 = await session.openCase("v5.ts");
    const native = await session.edit(v5.source, v5.revision, { kind: "insert", before: 0, name: "windows.verifyVisible", args: ["settings"] });
    assert.match(native.source, /test-api-v8\.d\.ts/);
    await session.saveCase(v5.id, native.source, v5.revision);
    const v6 = await session.openCase("v6.ts");
    const bound = await session.edit(v6.source, v6.revision, { kind: "insert", before: 0, name: "windows.setText", args: ["name", { input: "who" }] });
    assert.match(bound.source, /test-api-v8\.d\.ts/);
    await session.saveCase(v6.id, bound.source, v6.revision);
    const v7 = await session.openCase("v7.ts");
    const advanced = await session.edit(v7.source, v7.revision, { kind: "insert", before: 0, name: "verifyOptionSelectedByLabel", args: ["topics", { input: "topic" }] });
    assert.match(advanced.source, /test-api-v8\.d\.ts/);
    await session.saveCase(v7.id, advanced.source, v7.revision);
    assert.equal(await readFile(join(include, "test-api-v7.d.ts"), "utf8"), await readFile(new URL("../core/test-api-v7.d.ts", import.meta.url), "utf8"));
    const ts = createRequire(import.meta.url)(process.env.STUDIO_TYPESCRIPT_MODULE ?? "typescript") as typeof TS;
    const config = ts.readConfigFile(join(root, "tsconfig.json"), ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
    const program = ts.createProgram(parsed.fileNames, { ...parsed.options, types: [] });
    const messages = ts.getPreEmitDiagnostics(program).map(d => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    assert.deepEqual(messages, []);
    const types = join(root, "Include", "studio", "test-api-v8.d.ts");
    await writeFile(types, "// Team edits\n");
    await assert.rejects(session.newCase("Second"), /conflicts/);
    assert.equal(await readFile(types, "utf8"), "// Team edits\n");
  });
});

test("settings persist typed variables and alternative locators and preserve the winning revision", async () => {
  await fixture(async parent => {
    const session = new StudioSession();
    await session.newProject(parent, "Repository", base);
    const settings = { baseUrl: base, variables: { zero: 0, enabled: false }, extra: "keep" };
    const profile = await session.saveSetting("profile", "qa", settings, null);
    assert.deepEqual((await session.openSetting("profile", "qa")).value, settings);
    const edits = await Promise.allSettled(["a", "b"].map(label =>
      session.saveSetting("profile", profile.id, { ...settings, extra: label }, profile.revision)));
    assert.equal(edits.filter(entry => entry.status === "fulfilled").length, 1);
    await assert.rejects(session.saveSetting("profile", "qa", settings, profile.revision), /changed outside/);
    await assert.rejects(session.saveSetting("profile", "qa", settings, null), /already exists/);
    await assert.rejects(session.saveSetting("profile", "bad", { ...settings, timeoutMs: 1 }, null), /timeoutMs/);
    const object = { kind: "css", value: "#changed", alternatives: [{ kind: "label", value: "Display name" }] };
    const saved = await session.saveSetting("object", "profile/name", object, null);
    assert.deepEqual((await session.openSetting("object", saved.id)).value, object);
    await assert.rejects(session.saveSetting("object", "../outside", object, null), /valid project object/);
    await assert.rejects(session.saveSetting("object", "profile/name", { kind: "unknown", value: "a" }, saved.revision), /Unsupported locator/);
    assert.equal((await session.openSetting("object", saved.id)).revision, saved.revision);
    const project = await session.openProject(join(parent, "Repository"));
    assert.deepEqual(project.objects, ["profile/name"]);
    assert.deepEqual(project.profiles, ["default", "qa"]);
  });
});

test("Where used resolves literal targets to the test receiver including closures and dynamic values", () => {
  const source = [
    'export default async function test(web, vars) {',
    '  await web.setText("profile/name", vars.name);',
    '  const closure = () => web.getText("profile/name");',
    '  const shadow = web => web.getText("profile/name");',
    '  await web.verifyTitle("profile/name");',
    '  await web.click(vars.dynamic);',
    '  // web.click("profile/name")',
    '}'
  ].join("\n");
  assert.deepEqual(objectReferences(source, "profile/name"), [2, 3]);
});

test("switching tabs keeps unsaved Script text, selection and undo history, and reloads an externally edited clean tab", async () => {
  const session = new StudioSession();
  await session.openProject(fileURLToPath(new URL("../../fixtures/profile/", import.meta.url)), true);
  const draft = await session.openCase("Save Profile.ts");
  const cached = untouched(draft);
  const edited = { ...cached, source: draft.source + "// Work in progress", mode: "script" as const, selected: 2,
    history: { past: [draft.source], future: [] } };
  const changed = { ...draft, revision: "another-revision", source: "// Team edit" };
  let reads = 0;
  const read = async () => { reads++; return changed; };
  assert.equal(await reopenBuffer(draft.id, edited, read), edited);
  assert.equal(reads, 0);
  assert.equal(await reopenBuffer(draft.id, cached, async () => draft), cached);
  const reopened = await reopenBuffer(draft.id, cached, read);
  assert.equal(reopened.source, changed.source);
  assert.deepEqual(reopened.history, { past: [], future: [] });
});
