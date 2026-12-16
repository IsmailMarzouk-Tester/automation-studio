import { parseArgs } from "node:util";
import { basename, dirname, isAbsolute, relative, resolve, extname, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { StudioError } from "../core/model.ts";
import type { GroupOutcome } from "../runner/suite.ts";
import type { BrowserName } from "../engine-web/browser.ts";
import { browserNames } from "../engine-web/browser.ts";
import { readProject } from "../core/project.ts";
import { loadScript } from "../core/test-case.ts";
import { runTest } from "../runner/run.ts";
import { writeReports } from "../reporter/report.ts";

export const exitCodes: Record<GroupOutcome, number> = { passed: 0, failed: 1, flaky: 1, invalid: 2, blocked: 3, "no-tests": 4, cancelled: 130 };

async function main(args: string[]) {
  const flags = parseArgs({
    args, allowPositionals: true, options: {
      project: { type: "string" },
      target: { type: "string", default: "web" },
      "check-url": { type: "boolean" },
      json: { type: "boolean" },
      test: { type: "string", default: "fixtures/profile/Test Cases/Save Profile.ts" },
      profile: { type: "string", default: "healthy" },
      browser: { type: "string", default: "chromium" },
      output: { type: "string", default: "runs" },
      suite: { type: "string" },
      collection: { type: "string" },
      report: { type: "string" },
      step: { type: "string" },
      "run-id": { type: "string" },
      apply: { type: "boolean" },
      tag: { type: "string", multiple: true },
      parallel: { type: "string", default: "1" },
      demo: { type: "boolean" },
      evidence: { type: "boolean" },
      video: { type: "boolean" },
      help: { type: "boolean" }
    }
  });
  if (flags.values.help) {
    console.log("studio run --project file.json --test file.ts --profile name [--browser chromium] [--output runs] [--demo]");
    console.log("studio suite --project file.json --suite name.json --profile name [--tag smoke] [--parallel 1] [--browser chromium] [--demo]");
    console.log("studio collection --project file.json --collection name.json [--output runs] [--demo]");
    console.log("studio doctor --project file.json --profile name --target web|api|android|windows [--browser chromium] [--check-url] [--demo] [--json]");
    console.log("studio windows-spy --project file.json --profile name [--demo]");
    console.log("studio history [--output runs]");
    console.log("studio review-locator --project project.studio.json --report result.json --step 1 [--run-id attempt-id] [--apply]");
    console.log("Add --evidence to save a browser screenshot and Playwright trace for failed attempts.");
    console.log("Add --video to include video in that evidence when Playwright FFmpeg is installed.");
    return 0;
  }
  if (flags.positionals.length !== 1 || !["run", "suite", "collection", "review-locator", "history", "windows-spy", "doctor"].includes(flags.positionals[0])) {
    throw new StudioError("invalid", "Choose run, suite, collection, review-locator, windows-spy, history or doctor. See --help for usage.");
  }
  const { project = "fixtures/profile/project.studio.json", test, profile, browser, output, demo } = flags.values;
  if (flags.positionals[0] === "doctor") {
    const { checkReadiness } = await import("../runner/readiness.ts");
    const result = await checkReadiness(project, { profile, target: flags.values.target, browser, checkUrl: flags.values["check-url"] === true }, demo === true);
    if (flags.values.json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log("Readiness checks: " + result.outcome.toUpperCase());
      for (const check of result.checks) console.log(check.status + "  " + check.name + " — " + check.detail);
    }
    return exitCodes[result.outcome];
  }
  if (flags.positionals[0] === "windows-spy") {
    const { inspectWindows } = await import("../engine-desktop/spy.ts");
    console.log(JSON.stringify(await inspectWindows(await readProject(project, profile), demo === true), null, 2));
    return 0;
  }
  if (flags.positionals[0] === "history") {
    const { writeRunHistory } = await import("../studio/history.ts");
    const history = await writeRunHistory(output);
    console.log("Run history: " + history.file + " (" + history.runs + " saved runs, " + history.skipped + " unreadable)");
    return 0;
  }
  if (flags.positionals[0] === "review-locator") {
    if (!flags.values.project) throw new StudioError("invalid", "Select the repository explicitly with --project.");
    const { reviewLocator } = await import("./review-locator.ts");
    const review = await reviewLocator(project, flags.values.report, flags.values.step, flags.values.apply === true, flags.values["run-id"]);
    console.log(JSON.stringify(review, null, 2));
    return 0;
  }
  const recordVideo = flags.values.video === true;
  const evidenceOutput = flags.values.evidence || recordVideo ? output : undefined;
  if (!browserNames.includes(browser as BrowserName)) throw new StudioError("invalid", "Unsupported browser: " + browser);
  const abort = new AbortController();
  const interrupt = () => abort.abort();
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    if (flags.positionals[0] === "collection") {
      const filename = flags.values.collection;
      if (!filename) throw new StudioError("invalid", "Pass a collection filename with --collection.");
      const { runCollection } = await import("../runner/suite-collection.ts");
      const collection = await runCollection({ manifest: project, filename, demo, signal: abort.signal, evidenceOutput, reportOutput: output, recordVideo });
      const report = await writeReports(collection, output);
      console.log(collection.outcome.toUpperCase() + " " + collection.name + " (" + collection.targets.length + " targets)");
      for (const target of collection.targets) console.log(target.outcome + " " + target.suite + " [" + target.profile + "/" + target.browser + "]");
      console.log("Report: " + report);
      return exitCodes[collection.outcome];
    }
    if (flags.positionals[0] === "suite") {
      const filename = flags.values.suite;
      if (!filename) throw new StudioError("invalid", "Pass a suite filename with --suite.");
      const { runSuite } = await import("../runner/suite.ts");
      const suite = await runSuite({
        manifest: project, filename, profile, browser: browser as BrowserName, demo,
        tags: flags.values.tag, parallel: Number(flags.values.parallel), signal: abort.signal, evidenceOutput, reportOutput: output, recordVideo
      });
      const report = await writeReports(suite, output);
      console.log(suite.outcome.toUpperCase() + " " + suite.name + " (" + suite.cases.length + " cases)");
      for (const id of suite.excludedDrafts) console.log("excluded unverified draft " + id);
      for (const entry of suite.cases) {
        const last = entry.attempts.at(-1);
        const device = last?.android;
        console.log(entry.outcome + " " + entry.test + (entry.excel ? " [" + entry.excel.file + " / " + entry.excel.sheet + " / row " + entry.excel.row + "]" :
          entry.row === null ? "" : " row " + entry.row) +
          (last?.windows ? " [Windows: " + (last.windows === "fixture" ? "simulated fixture" : "Appium target") + "]" : "") +
          (device ? " [Android: " + (device === "fixture" ? "simulated fixture" : "Appium target") + "]" : ""));
      }
      for (const event of suite.listeners ?? []) console.log(event.outcome + " " + event.phase + " " + event.listener);
      if (suite.reason) console.log(suite.reason);
      console.log("Report: " + report);
      return exitCodes[suite.outcome];
    }
    const config = await readProject(project, profile);
    const scriptFile = resolve(test);
    if (extname(scriptFile) !== ".ts") throw new StudioError("invalid", "A test must be a TypeScript file.");
    const caseId = relative(resolve(dirname(project), "Test Cases"), scriptFile);
    const inProject = !isAbsolute(caseId) && caseId !== ".." && !caseId.startsWith(".." + sep);
    const snapshot = await loadScript(scriptFile, inProject ? caseId.split(sep).join("/") : basename(scriptFile));
    let script;
    try {
      script = (await import(pathToFileURL(scriptFile).href)).default;
    } catch {
      throw new StudioError("invalid", "Could not load the test script. Verify its filename, imports and TypeScript syntax.");
    }
    if (typeof script !== "function") throw new StudioError("invalid", "Test script must export a default function.");
    if ((await loadScript(scriptFile, snapshot.id)).revision !== snapshot.revision) throw new StudioError("invalid", "The test changed while loading. Run it again.");
    const result = await runTest({ project: config, script, profileName: profile, scriptFile, source: { file: snapshot.id, sha256: snapshot.revision }, browserName: browser as BrowserName,
      demo, signal: abort.signal, evidenceOutput, reportOutput: output, recordVideo });
    const filename = await writeReports(result, output);
    console.log(result.outcome.toUpperCase() + " " + result.test + " (" + profile + ")");
    if (result.windows) console.log("Windows: " + (result.windows === "fixture" ? "simulated fixture" : "Appium target"));
    if (result.android) console.log("Android: " + (result.android === "fixture" ? "simulated fixture" : "Appium target"));
    for (const [index, step] of result.steps.entries()) {
      console.log((index + 1) + ". " + step.status + " " + step.action + (step.target ? " " + step.target : "") +
        (step.casePath?.length ? " [" + step.casePath.join(" → ") + "]" : "") +
        (step.keywordPath?.length ? " [keyword " + step.keywordPath.join(" -> ") + "]" : ""));
      if (step.reason) console.log("   " + step.reason);
      if (step.locatorFallback) console.log("   " + (step.status === "passed" ? "Locator proposal: " : "Fallback used: ") + JSON.stringify(step.locatorFallback.used));
      if (step.status === "failed" && step.expected !== undefined) {
        console.log("   Expected " + JSON.stringify(step.expected) + " / actual " + JSON.stringify(step.actual));
      }
    }
    if (result.reason) console.log(result.reason);
    for (const event of result.listeners ?? []) console.log(event.outcome + " " + event.phase + " " + event.listener);
    console.log("Report: " + filename);
    return exitCodes[result.outcome];
  } finally {
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
  }
}

main(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(error => {
  console.error(error instanceof Error ? error.message : "Unexpected CLI error.");
  process.exitCode = error instanceof StudioError ? exitCodes[error.outcome] : 2;
});
