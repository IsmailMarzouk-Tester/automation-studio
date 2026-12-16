import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runSuite } from "./suite.ts";
import { renderHtml, renderJUnit } from "../reporter/report.ts";
import type { BrowserName } from "../engine-web/browser.ts";

const manifest = fileURLToPath(new URL("../../fixtures/profile/project.studio.json", import.meta.url));
const browser = (process.env.STUDIO_TEST_BROWSER || "chromium") as BrowserName;

test("API and Chrome observe the same prepared record, report both defects and verify cleanup", { timeout: 90_000 }, async () => {
  for (const profile of ["healthy", "broken"]) {
    const suite = await runSuite({ manifest, filename: "API and Browser.json", profile, browser, demo: true, parallel: 2 });
    const attempts = suite.cases.map(entry => entry.attempts[0]);
    assert.equal(suite.outcome, profile === "healthy" ? "passed" : "failed", JSON.stringify(suite));
    assert.deepEqual(attempts.map(a => a.browser), ["none", browser]);
    for (const run of attempts) {
      assert.equal(run.steps.at(-1)?.actual, "404");
      assert.equal(run.steps.at(-1)?.status, "passed");
    }
    if (profile === "broken") {
      const failures = attempts.flatMap(a => a.steps.filter(s => s.status === "failed"));
      assert.deepEqual(failures.map(s => [s.action, s.expected, s.actual]), [
        ["verifyJsonValue", "Studio QA", "Original"], ["verifyText", "Studio QA", "Original"]
      ]);
      assert.match(renderJUnit(suite), /tests="2" failures="2" errors="0"/);
      assert.match(renderHtml(suite), /\$\.data\.profile\.name/);
    }
  }
});
