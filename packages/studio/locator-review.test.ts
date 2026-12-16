import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright";
import type { Mobile, Project, Result, WS } from "../core/model.ts";
import { readProject } from "../core/project.ts";
import { reviewLocator } from "../cli/review-locator.ts";
import { makeWebUI } from "../keywords/web-ui.ts";
import { resolveWebLocator } from "../keywords/locators.ts";
import { createSteps } from "../keywords/steps.ts";
import { canReviewLocator, prepareLocatorReview } from "./locator-review.ts";
import { openSetting, saveSetting } from "./project-settings.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const original = { kind: "role", role: "button", value: "Save", description: "Profile action",
  alternatives: [{ kind: "testId", value: "submit", note: "v2" }, { kind: "css", value: ".save", owner: "QA" }] };
const runs = fileURLToPath(new URL("../../runs/", import.meta.url));

test("fallbacks can agree on one element but conflicting unique matches stop playback", async () => {
  type Candidate = { ids: Set<string>; count(): Promise<number>; waitFor(): Promise<void>; or(other: Candidate): Candidate };
  function locator(ids: Set<string>): Candidate {
    return { ids, count: async () => ids.size,
      waitFor: async () => { if (!ids.size) throw Object.assign(new Error(), { name: "TimeoutError" }); },
      or: (other: { ids: Set<string> }) => locator(new Set([...ids, ...other.ids])) };
  }
  for (const agree of [true, false]) {
    const scope = { getByLabel: () => locator(new Set()), getByTestId: () => locator(new Set(["save"])),
      locator: () => locator(new Set([agree ? "save" : "cancel"])) } as unknown as Page;
    const object = { kind: "label" as const, value: "Old label",
      alternatives: [{ kind: "testId" as const, value: "submit" }, { kind: "css" as const, value: ".primary" }] };
    const resolution = resolveWebLocator(scope, object, "save", performance.now() + 1000, new AbortController().signal, false);
    if (agree) assert.deepEqual((await resolution).fallback?.used, object.alternatives[0]);
    else await assert.rejects(resolution, /identify different elements/);
  }
});

async function withProject(run: (root: string, manifest: string, project: Project) => Promise<void>) {
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "locator-review-"));
  try {
    const manifest = join(root, "project.studio.json");
    await mkdir(join(root, "Profiles"));
    await mkdir(join(root, "Object Repository"));
    await writeFile(manifest, JSON.stringify({ schemaVersion: 1, name: "Review" }));
    await writeFile(join(root, "Profiles", "test.json"), JSON.stringify({ baseUrl: "https://fixture.test" }));
    await writeFile(join(root, "Object Repository", "save.json"), JSON.stringify(original));
    await run(root, manifest, await readProject(manifest, "test"));
  } finally { await rm(root, { recursive: true, force: true }); }
}

async function replay(project: Project, matches = 1, clickFails = false) {
  const result: Result = { schemaVersion: 1, id: "test", startedAt: "", test: "Save", profile: "test", browser: "chrome", outcome: "passed", steps: [] };
  const locator = (count: number) => ({
    waitFor: async () => { if (!count) throw Object.assign(new Error(), { name: "TimeoutError" }); },
    count: async () => count,
    click: async () => { if (clickFails) throw new Error("Click failed"); }
  });
  const page = { getByRole: () => locator(0), getByTestId: () => locator(matches), locator: () => locator(0) } as unknown as Page;
  const signal = new AbortController().signal;
  const web = makeWebUI(async () => page, {} as WS, {} as Mobile, {} as import("../core/model.ts").Windows, project, createSteps(result, signal, () => []), new Set(), signal,
    { call: async () => {}, callKeyword: async () => {} }, async () => {});
  try { await web.click("save"); } catch { result.outcome = "failed"; }
  return result;
}

test("preview leaves the repository untouched; explicit approval survives reopening and playback", async () => withProject(async (root, manifest, project) => {
  const report = join(root, "result.json");
  const result = await replay(project);
  await writeFile(report, JSON.stringify(result));
  assert.ok(canReviewLocator(result.steps[0]));
  assert.equal((await reviewLocator(manifest, report, "1", false)).applied, false);
  const object = join(root, "Object Repository", "save.json");
  assert.equal(await readFile(object, "utf8"), JSON.stringify(original));
  assert.equal((await reviewLocator(manifest, report, "1", true)).applied, true);
  assert.deepEqual(JSON.parse(await readFile(object, "utf8")), { description: original.description, ...original.alternatives[0],
    alternatives: [{ kind: "role", role: "button", value: "Save" }, original.alternatives[1]] });
  const second = await replay(await readProject(manifest, "test"));
  assert.equal(second.outcome, "passed");
  assert.equal(second.steps[0].locatorFallback, undefined);
  await assert.rejects(reviewLocator(manifest, report, "1", true), /changed since/);
}));

test("a colleague's edit invalidates an open review and a subsequent preview of the old run", async () => withProject(async (root, _manifest, project) => {
  const step = (await replay(project)).steps[0];
  const file = await openSetting(root, "object", "save");
  const preview = prepareLocatorReview(step, file);
  const theirs = { ...file.value, description: "Teammate's update" };
  await saveSetting(root, "object", "save", theirs, file.revision);
  await assert.rejects(saveSetting(root, "object", "save", preview, file.revision), /changed/i);
  const current = await openSetting(root, "object", "save");
  assert.throws(() => prepareLocatorReview(step, current), /changed since/);
  assert.deepEqual(current.value, theirs);
}));

test("suite and collection proposals require an unambiguous attempt ID", async () => withProject(async (root, manifest, project) => {
  const result = await replay(project);
  const suite = { schemaVersion: 1, cases: [{ attempts: [result, { ...result, id: "another" }] }] };
  const path = join(root, "result.json");
  for (const report of [suite, { schemaVersion: 1, targets: [{ report: suite }, { outcome: "blocked" }] }]) {
    await writeFile(path, JSON.stringify(report));
    await assert.rejects(reviewLocator(manifest, path, "1", true), /--run-id/);
    await assert.rejects(reviewLocator(manifest, path, "1", true, "absent"), /match one attempt/);
    assert.equal((await reviewLocator(manifest, path, "1", false, "another")).object, "save");
  }
  await writeFile(path, JSON.stringify({ schemaVersion: 1, targets: [{ report: suite }, { report: suite }] }));
  await assert.rejects(reviewLocator(manifest, path, "1", true, result.id), /match one attempt/);
  assert.deepEqual((await openSetting(root, "object", "save")).value, original);
}));

test("ambiguous and failed interactions, older reports and redacted locators cannot be approved", async () => withProject(async (root, _manifest, project) => {
  const ambiguous = await replay(project, 2);
  assert.equal(ambiguous.outcome, "failed");
  assert.match(ambiguous.steps[0].reason!, /multiple elements/);
  assert.equal(canReviewLocator(ambiguous.steps[0]), false);
  const failed = (await replay(project, 1, true)).steps[0];
  assert.ok(failed.locatorFallback);
  assert.equal(canReviewLocator(failed), false);
  const step = (await replay(project)).steps[0];
  const file = await openSetting(root, "object", "save");
  const change = step.locatorFallback!;
  for (const altered of [
    { ...step, target: "another" }, { ...step, locatorFallback: { ...change, revision: undefined } },
    { ...step, locatorFallback: { ...change, used: { kind: "label" as const, value: "[REDACTED]" } } },
    { ...step, locatorFallback: { ...change, used: { kind: "label" as const, value: "invented" } } }
  ]) assert.throws(() => prepareLocatorReview(altered, file));
  assert.deepEqual((await openSetting(root, "object", "save")).value, original);
}));
