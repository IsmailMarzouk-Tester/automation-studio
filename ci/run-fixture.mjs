import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const { FIXTURE_TEST: fixture, TEST_PROFILE: profile, TEST_VERSION: version, REPORT_ROOT: output } = process.env;
const android = ["suite", "--project", "fixtures/android/project.studio.json", "--parallel", "3", "--suite"];
const modes = new Map([
  ["profile-save", ["run", "--video", "--browser", "chromium"]],
  ["api-only", ["run", "--test", "fixtures/profile/Test Cases/API/Record Lifecycle.ts"]],
  ["api-and-browser", ["suite", "--suite", "API and Browser.json", "--video", "--browser", "chromium"]],
  ["windows-sample", ["suite", "--project", "fixtures/windows/project.studio.json", "--suite", "Windows settings.json"]],
  ["android-sample", [...android, "Android Journeys.json"]],
  ["excel-profiles", [...android, "Excel profiles.json"]]
]);

if (!modes.has(fixture) || !["healthy", "broken"].includes(profile) || !output || !version) {
  console.error("Set FIXTURE_TEST, TEST_PROFILE, TEST_VERSION and REPORT_ROOT to run a CI fixture.");
  process.exitCode = 2;
} else {
  const folder = resolve(output);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "run-context.json"), JSON.stringify({ testVersion: version, fixtureVersion: version, fixture, profile }, null, 2));
  if (process.argv[2] !== "--prepare") {
    const result = spawnSync(process.execPath, ["packages/cli/cli.ts", ...modes.get(fixture), "--demo", "--profile", profile, "--output", folder],
      { cwd: root, stdio: "inherit", windowsHide: true });
    process.exitCode = result.status ?? (result.signal === "SIGINT" ? 130 : 3);
  }
}
