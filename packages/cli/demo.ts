import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { runSuite } from "../runner/suite.ts";

const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
const android = process.argv[2] === "--android";
const args = android ? ["suite", "--project", "fixtures/android/project.studio.json", "--suite", "Android Journeys.json"] :
  ["run", "--browser", process.argv[2] || process.env.STUDIO_TEST_BROWSER || "chromium"];
for (const [profile, expected] of [["healthy", 0], ["broken", 1]] as const) {
  const run = spawnSync(process.execPath, [cli, ...args, "--demo", "--profile", profile], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  if (run.stdout) process.stdout.write(run.stdout);
  if (run.status !== expected) {
    console.error("Demo expected exit " + expected + " for " + profile + "; received " + (run.status ?? run.error?.message));
    process.exitCode = 1;
    break;
  }
  if (android) {
    const report = run.stdout.split(/\r?\n/).find(line => line.startsWith("Report: "))?.slice(8);
    if (!report) throw new Error("The Android demo did not produce a report.");
    const suite: Awaited<ReturnType<typeof runSuite>> = JSON.parse(readFileSync(report, "utf8"));
    const failed = suite.cases.filter(item => item.outcome !== "passed");
    const check = failed[0]?.attempts[0]?.steps.find(step => step.status === "failed");
    if (suite.cases.length !== 3 || !suite.cases.every(item => item.attempts.length === 1 && item.attempts[0].android === "fixture") ||
        failed.length !== expected || (expected === 1 && (check?.action !== "mobile.verifyText" || check.expected !== "Studio QA" || check.actual !== "Original"))) {
      throw new Error("The Android demo did not produce the expected journey and assertion results.");
    }
    if (check) console.log("Expected " + JSON.stringify(check.expected) + " / actual " + JSON.stringify(check.actual));
  }
}
if (!process.exitCode) console.log("Demo verified the healthy pass and the deliberately broken save.");
