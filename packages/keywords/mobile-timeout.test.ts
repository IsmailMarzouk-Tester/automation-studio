import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { Result } from "../core/model.ts";
import { readProject } from "../core/project.ts";
import { androidFixture } from "../../fixtures/android/fixture.ts";
import { makeMobile } from "./mobile.ts";
import { createSteps } from "./steps.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const fixture = fileURLToPath(new URL("../../fixtures/android/project.studio.json", import.meta.url));

async function textCheck(first?: string) {
  const project = await readProject(fixture, "healthy");
  project.profile.timeoutMs = 220;
  const driver = await androidFixture(project.profile.baseUrl)(project.profile.android!, 500);
  const signal = new AbortController().signal;
  const result: Result = { schemaVersion: 1, id: "deadline", startedAt: "", profile: "healthy", browser: "none", test: "Text", outcome: "failed", steps: [] };
  const late = Promise.withResolvers<string>();
  let readCount = 0;
  const device = makeMobile(project, createSteps(result, signal, () => []), signal, async () => ({ ...driver,
    getElementText: async () => (++readCount === 1 && first !== undefined) ? first : late.promise }));
  // The simulated driver replies after the deadline even when its client has already stopped waiting.
  const reply = delay(350).then(() => late.resolve("Expected"));
  try { await assert.rejects(device.mobile.verifyText("about", "Expected")); }
  finally { await reply; await device.close(); }
  return result.steps[0];
}

test("Android preserves the last observed mismatch when a subsequent text read misses its deadline", async () => {
  const row = await textCheck("Original");
  assert.equal(row.expected, "Expected");
  assert.equal(row.actual, "Original");
  assert.match(row.reason!, /text differed/);
});

test("Android reports timeout when no text was observed and discards a late matching reply", async () => {
  const row = await textCheck();
  assert.equal(row.expected, "Expected");
  assert.equal(row.actual, undefined);
  assert.match(row.reason!, /configured timeout/);
});
