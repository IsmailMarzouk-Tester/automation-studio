import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { readProject } from "../core/project.ts";
import type { BrowserName } from "../engine-web/browser.ts";
import { runTest } from "./run.ts";
import { mapWithLimit } from "./suite.ts";

const fixture = new URL("../../fixtures/profile/", import.meta.url);
const manifest = fileURLToPath(new URL("project.studio.json", fixture));
const browserName = (process.env.STUDIO_TEST_BROWSER || "chromium") as BrowserName;
const journeys = [
  "Save Profile.ts", "Sign In.ts", "Reject Invalid Sign In.ts", "Navigate Between Pages.ts",
  "Interact With Browser Controls.ts", "Save Profile Across Layouts.ts"
];

test("six browser journeys each pass ten independent runs", { timeout: 420_000 }, async context => {
  const healthy = await readProject(manifest, "healthy");
  const restyled = await readProject(manifest, "restyled");
  const cases = await Promise.all(journeys.map(async filename => {
    const url = new URL("Test Cases/" + filename, fixture);
    const { default: script } = await import(url.href);
    const layoutChanged = filename === "Save Profile Across Layouts.ts";
    return { script, scriptFile: fileURLToPath(url), profileName: layoutChanged ? "restyled" : "healthy",
      project: layoutChanged ? restyled : healthy, browserName, demo: true };
  }));
  const jobs = Array.from({ length: 10 }, (_, round) => cases.map(input => ({ round: round + 1, input }))).flat();
  const results = await mapWithLimit(jobs, 3, async ({ round, input }) => ({ round, result: await runTest(input) }));
  const failures = results.filter(({ result }) => result.outcome !== "passed").map(({ round, result }) => ({
    round, test: result.test, reason: result.reason, lastStep: result.steps.at(-1)
  }));
  assert.deepEqual(failures, []);
  assert.equal(new Set(results.map(({ result }) => result.id)).size, 60);
  assert.equal(results.filter(({ result }) => result.profile === "restyled" && result.steps.some(step => step.locatorFallback)).length, 10);
  for (const journey of journeys) {
    const count = results.filter(({ result }) => result.test === journey && result.outcome === "passed").length;
    assert.equal(count, 10);
    context.diagnostic(`${journey}: ${count}/10 passed`);
  }
});
