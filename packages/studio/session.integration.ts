import assert from "node:assert/strict";
import test from "node:test";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { StudioSession, runStudioTest } from "./session.ts";
import { createTestCase } from "./project-files.ts";
import type { BrowserName } from "../engine-web/browser.ts";
import type { StepProgress } from "../core/model.ts";

const root = fileURLToPath(new URL("../../fixtures/profile/", import.meta.url));
const browser = (process.env.STUDIO_TEST_BROWSER || "chromium") as BrowserName;

test("a fresh Manual project runs the same saved TypeScript from Studio and the CLI", { timeout: 90_000 }, async () => {
  const runs = fileURLToPath(new URL("../../runs", import.meta.url));
  await mkdir(runs, { recursive: true });
  const parent = await mkdtemp(join(runs, "manual-author-"));
  try {
    const studio = new StudioSession();
    await studio.newProject(parent, "Team project", "https://studio-fixture.test/healthy");
    const project = join(parent, "Team project");
    await studio.openProject(project, true);
    await studio.saveSetting("profile", "review", { baseUrl: "https://studio-fixture.test/healthy", variables: { team: "QA" } }, null);
    const object = { kind: "css", value: "#absent", alternatives: [{ kind: "label", value: "Display name" }] };
    await studio.saveSetting("object", "profile/edited-name", object, null);
    assert.deepEqual(await studio.previewObject("review", browser, "/", object), [0, 1]);
    assert.deepEqual(await studio.previewObject("review", browser, "/ambiguous", { kind: "role", role: "button", value: "Save" }), [2]);
    const test = await studio.newCase("Check profile title");
    let edited = await studio.edit(test.source, test.revision, { kind: "insert", before: 0, name: "openBrowser", args: ["/"] });
    edited = await studio.edit(edited.source, edited.view.revision, { kind: "insert", before: 1, name: "verifyTitle", args: ["Profile settings"] });
    edited = await studio.edit(edited.source, edited.view.revision, { kind: "insert", before: 2, name: "verifyValue", args: ["profile/edited-name", "Original"] });
    const saved = await studio.saveCase(test.id, edited.source, test.revision);
    const uses = await studio.objectUses("profile/edited-name");
    assert.equal(uses[0]?.file, "Test Cases/Check profile title.ts");
    assert.equal(saved.source.split("\n")[uses[0].line - 1].trim(), 'await WebUI.verifyValue("profile/edited-name", "Original");');
    const result = await runStudioTest(await studio.runTarget({ id: saved.id, revision: saved.revision, profile: "review", browser }));
    assert.equal(result.outcome, "passed", JSON.stringify(result));
    const cli = fileURLToPath(new URL("../cli/cli.ts", import.meta.url));
    const run = await promisify(execFile)(process.execPath, [cli, "run", "--demo", "--project", join(project, "project.studio.json"),
      "--test", join(project, "Test Cases", saved.id), "--profile", "review", "--browser", browser, "--output", join(project, "Reports")]);
    assert.match(run.stdout, /PASSED Check profile title.ts/);
    assert.match(run.stdout, /2\. passed verifyTitle/);
    assert.match(run.stdout, /3\. passed verifyValue profile\/edited-name/);
  } finally { if (dirname(parent) === runs) await rm(parent, { recursive: true, force: true }); }
});

test("the desktop session runs a saved TypeScript test and returns the real failed comparison", { timeout: 60_000 }, async () => {
  const session = new StudioSession();
  await session.openProject(root, true);
  const { id, revision } = await session.openCase("Save Profile.ts");
  const target = await session.runTarget({ id, revision, profile: "broken", browser });
  const events: StepProgress[] = [];
  const result = await runStudioTest(target, undefined, event => {
    events.push(event);
    if (events.length === 1) throw new Error("Disconnected observer");
  });
  assert.equal(result.outcome, "failed", JSON.stringify(result));
  assert.equal(result.steps.at(-1)?.expected, "Studio QA");
  assert.equal(result.steps.at(-1)?.actual, "Original");
  assert.deepEqual(events.filter(e => e.status === "running").map(e => e.index), result.steps.map((_, index) => index));
  assert.deepEqual(events.filter(e => e.status !== "running").map(e => e.status), result.steps.map(s => s.status));
  assert.ok(events.every(e => Object.keys(e).sort().join(",") === "action,durationMs,index,status"));
  assert.doesNotMatch(JSON.stringify(events), /Studio QA|Original|profile\/name/);
});

test("Manual control flow survives a save and drives the browser in the expected order", { timeout: 60_000 }, async () => {
  const runs = fileURLToPath(new URL("../../runs", import.meta.url));
  await mkdir(runs, { recursive: true });
  const workspace = await mkdtemp(join(runs, "manual-control-"));
  try {
    await cp(root, workspace, { recursive: true });
    const session = new StudioSession();
    await session.openProject(workspace, true);
    const original = await createTestCase(workspace, "Manual Flow", [
      "export default async web => {",
      "  await web.openBrowser('/');",
      "  await web.verifyValue('profile/name', 'Unexpected');",
      "  await web.verifyValue('profile/name', 'Original');",
      "  await web.verifyText('profile/status', '');",
      "};"
    ].join("\n"));
    let draft = await session.openCase(original.id);
    const update = (change: Parameters<StudioSession["edit"]>[2]) => session.edit(draft.source, draft.view.revision, change);
    draft = { ...draft, ...await update({ kind: "insertVariable", name: "enabled", value: true }) };
    draft = { ...draft, ...await update({ kind: "updateVariable", row: 0, value: false }) };
    draft = { ...draft, ...await update({ kind: "wrap", row: 2, wrapper: { kind: "if", condition: "enabled" } }) };
    draft = { ...draft, ...await update({ kind: "wrap", row: 5, wrapper: { kind: "repeat", times: 2 } }) };
    draft = { ...draft, ...await update({ kind: "wrap", row: 8, wrapper: { kind: "try" } }) };
    const closing = draft.view.rows.findIndex(row => row.kind === "block" && row.label === "Finally" && row.closes);
    draft = { ...draft, ...await update({ kind: "insert", before: closing, name: "verifyValue", args: ["profile/name", "Original"] }) };
    const saved = await session.saveCase(original.id, draft.source, original.revision);
    const result = await runStudioTest(await session.runTarget({ id: saved.id, revision: saved.revision, profile: "healthy", browser }));
    assert.equal(result.outcome, "passed", JSON.stringify(result));
    assert.deepEqual(result.steps.map(step => step.action), ["openBrowser", "verifyValue", "verifyValue", "verifyText", "verifyValue"]);
    assert.ok(!result.steps.some(step => step.expected === "Unexpected"));
  } finally {
    if (dirname(workspace) === runs) await rm(workspace, { recursive: true, force: true });
  }
});

test("Studio discovers a project keyword and runs it from a saved Manual step", { timeout: 60_000 }, async () => {
  const runs = fileURLToPath(new URL("../../runs", import.meta.url));
  await mkdir(runs, { recursive: true });
  const workspace = await mkdtemp(join(runs, "manual-keyword-"));
  try {
    await cp(root, workspace, { recursive: true });
    await writeFile(join(workspace, "Keywords", "Ignored.d.ts"), "export type Ignored = string;\n");
    await writeFile(join(workspace, "Keywords", "Name with spaces.ts"), "export default async () => {};\n");
    const session = new StudioSession();
    assert.deepEqual((await session.openProject(workspace, true)).keywords, ["EnterDisplayName", "Name with spaces"]);
    const original = await createTestCase(workspace, "Use Project Keyword", "export default async web => {\n  await web.openBrowser('/');\n};\n");
    let draft = await session.openCase(original.id);
    draft = { ...draft, ...await session.edit(draft.source, draft.view.revision,
      { kind: "insert", before: 1, name: "callKeyword", args: ["EnterDisplayName", '{"displayName":"From Manual"}'] }) };
    assert.equal(draft.view.rows[1]?.kind, "keyword");
    draft = { ...draft, ...await session.edit(draft.source, draft.view.revision,
      { kind: "insert", before: 2, name: "verifyValue", args: ["profile/name", "From Manual"] }) };
    const saved = await session.saveCase(original.id, draft.source, original.revision);
    assert.match(saved.source, /await web\.callKeyword\("EnterDisplayName"/);
    const result = await runStudioTest(await session.runTarget({ id: saved.id, revision: saved.revision, profile: "healthy", browser }));
    assert.equal(result.outcome, "passed", JSON.stringify(result));
    assert.deepEqual(result.steps.map(step => step.action), ["openBrowser", "callKeyword", "setText", "verifyValue"]);
    assert.deepEqual(result.steps[2].keywordPath, ["EnterDisplayName"]);
    assert.equal(result.steps[3].actual, "From Manual");
    assert.equal(result.steps[3].keywordPath, undefined);
  } finally { if (dirname(workspace) === runs) await rm(workspace, { recursive: true, force: true }); }
});
