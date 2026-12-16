import { randomUUID } from "node:crypto";
import { basename, resolve } from "node:path";
import { createFixtureService } from "../../fixtures/profile/api-fixture.ts";
import { launchBrowser } from "../engine-web/browser.ts";
import type { BrowserName } from "../engine-web/browser.ts";
import { StudioError } from "../core/model.ts";
import type { Project, Result, StepProgress, TestListenerContext, TestScript } from "../core/model.ts";
import type { Browser, Page } from "playwright";
import { makeWebUI } from "../keywords/web-ui.ts";
import { createSteps, explain } from "../keywords/steps.ts";
import { makeWS } from "../keywords/ws.ts";
import { windowsFixture } from "../../fixtures/windows/fixture.ts";
import { makeWindows } from "../keywords/windows.ts";
import { makeMobile } from "../keywords/mobile.ts";
import { androidFixture } from "../../fixtures/android/fixture.ts";
import { createCaseCalls } from "./call-test-case.ts";
import { listenerRun, untilAbort } from "./listeners.ts";
import { trackFailureEvidence } from "./failure-evidence.ts";
import { startFailureVideo } from "./failure-video.ts";
import { stepScreenshots } from "./step-screenshots.ts";

export type RunInput = {
  project: Project;
  script: TestScript;
  profileName: string;
  scriptFile: string;
  source?: Result["source"];
  browserName: BrowserName;
  demo?: boolean;
  evidenceOutput?: string;
  reportOutput?: string | null;
  recordVideo?: boolean;
  signal?: AbortSignal;
  onStep?: (progress: StepProgress) => void;
};

export async function runTest(input: RunInput): Promise<Result> {
  const result: Result = {
    schemaVersion: 1,
    id: randomUUID(),
    startedAt: new Date().toISOString(),
    project: input.project.name,
    profile: input.profileName,
    browser: input.browserName,
    test: basename(input.scriptFile),
    ...(input.source ? { source: input.source } : {}),
    outcome: "blocked",
    steps: []
  };
  const secrets = new Set<string>();
  const screenshotOutput = input.reportOutput === null ? undefined : input.reportOutput ?? input.evidenceOutput ??
    (input.project.root ? resolve(input.project.root, "Reports") : undefined);
  const screenshots = stepScreenshots(screenshotOutput, result.id);
  const controller = new AbortController();
  const signal = controller.signal;
  const abort = () => controller.abort(new StudioError("cancelled", "Run cancelled."));
  if (input.signal?.aborted) abort();
  else input.signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => {
    controller.abort(new StudioError("failed", "Test exceeded its configured run timeout."));
  }, input.project.profile.runTimeoutMs);
  let browser: Browser | undefined;
  let evidenceCapture: Awaited<ReturnType<typeof trackFailureEvidence>> | undefined;
  let recording: Awaited<ReturnType<typeof startFailureVideo>> | undefined;
  const onAbort = () => { void browser?.close().catch(() => undefined); };
  signal.addEventListener("abort", onAbort, { once: true });
  function recordFailure(cause: unknown) {
    const error = explain(signal.aborted ? signal.reason : cause);
    result.outcome = error.outcome;
    result.reason = error.message;
  }
  const fixture = input.demo ? createFixtureService() : undefined;
  const send = async (request: Request) => {
    if (!fixture) return fetch(request);
    if (new URL(request.url).origin !== "https://studio-fixture.test") throw new StudioError("blocked", "Demo requests must use the fixture profile.");
    return fixture(request);
  };
  let opening: Promise<Page> | undefined;
  let desktop: ReturnType<typeof makeWindows> | undefined;
  let device: ReturnType<typeof makeMobile> | undefined;
  async function startPage() {
    signal.throwIfAborted();
    browser = await launchBrowser(input.browserName);
    signal.throwIfAborted();
    if (input.recordVideo && input.evidenceOutput) recording = await startFailureVideo(browser, input.evidenceOutput);
    signal.throwIfAborted();
    const recorded = recording && "context" in recording ? recording : undefined;
    const context = recorded?.context ?? await browser.newContext();
    if (fixture) {
      await context.route("**/*", async route => {
        const req = route.request();
        if (new URL(req.url()).origin !== "https://studio-fixture.test") return route.abort();
        const payload = req.postDataBuffer();
        const response = await fixture(new Request(req.url(), { method: req.method(), headers: req.headers(), body: payload ? new Uint8Array(payload) : undefined }));
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
      });
    }
    if (input.evidenceOutput) evidenceCapture = await trackFailureEvidence(context, input.evidenceOutput, result.id);
    const page = recorded?.page ?? await context.newPage();
    signal.throwIfAborted();
    return page;
  }
  try {
    signal.throwIfAborted();
    const calls = createCaseCalls({ root: input.project.root, scriptFile: input.scriptFile, pluginKeywords: input.project.pluginKeywords,
      variables: input.project.profile.variables, signal, runId: result.id });
    const step = createSteps(result, signal, calls.trail, input.onStep);
    const ws = makeWS(input.project, step, signal, secrets, calls.variables, send);
    device = makeMobile(input.project, step, signal, input.demo ? androidFixture(input.project.profile.baseUrl) : undefined);
    desktop = makeWindows(input.project, step, signal, input.demo ? windowsFixture(input.project.profile.baseUrl) : undefined);
    const web = makeWebUI(() => opening ??= startPage(), ws, device.mobile, desktop.windows, input.project, step, secrets, signal, calls, screenshots.capture);
    const listenerContext: TestListenerContext = { id: result.id, test: result.test, profile: result.profile, browser: result.browser, signal, web };
    const listeners = await listenerRun(input.project, "Test", listenerContext, { checkSteps: () => {
      const start = result.steps.length;
      return () => {
        if (result.steps.slice(start).some(row => row.status === "failed")) throw new Error("A listener WebUI step failed.");
      };
    } });
    try {
      await listeners.before();
      const start = result.steps.length;
      await untilAbort(signal, () => input.script(web, input.project.profile.variables));
      signal.throwIfAborted();
      const steps = result.steps.slice(start);
      // A test may catch a step error to perform cleanup. Keep its classification for CI.
      const unsuccessful = steps.filter(row => row.status === "failed");
      const cause = unsuccessful.find(row => row.failureOutcome === "cancelled") ??
        unsuccessful.find(row => row.failureOutcome === "invalid") ??
        unsuccessful.find(row => row.failureOutcome === "blocked") ?? unsuccessful[0];
      if (cause) throw new StudioError(cause.failureOutcome ?? "failed", cause.reason ?? "One or more recorded steps failed.");
      if (!steps.some(row => /^((windows|mobile)\.)?verify/.test(row.action))) throw new StudioError("invalid", "The test has no verifications.");
      result.outcome = "passed";
    } catch (cause) {
      recordFailure(cause);
      if (result.outcome === "failed" && !secrets.size) await evidenceCapture?.capture();
    }
    await listeners.after(result.outcome);
    if (listeners.events.length) result.listeners = listeners.events;
    if (result.outcome === "passed") {
      signal.throwIfAborted();
      const failed = listeners.events.find(event => event.outcome === "failed");
      if (failed) throw new StudioError("failed", failed.reason ?? "A test listener failed.");
    }
  } catch (cause) {
    recordFailure(cause);
  } finally {
    // A cancellation can win the race with browser launch. Join startup before finalizing artifacts.
    await opening?.catch(() => undefined);
    if (result.steps.some(row => row.action.startsWith("mobile."))) result.android = input.demo ? "fixture" : "appium";
    if (result.steps.some(row => row.action.startsWith("windows."))) result.windows = input.demo ? "fixture" : "appium";
    if (!opening && (result.windows || result.android || result.steps.some(row => row.action === "sendRequest"))) result.browser = "none";
    try { await device?.close(); } catch {
      const message = "The Android session could not be closed.";
      if (result.outcome === "passed") { result.outcome = "blocked"; result.reason = message; }
      else result.reason = [result.reason, message].filter(Boolean).join(" ");
    }
    try { await desktop?.close(); } catch {
      const message = "The Windows session could not be closed.";
      if (result.outcome === "passed") { result.outcome = "blocked"; result.reason = message; }
      else result.reason = [result.reason, message].filter(Boolean).join(" ");
    }
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", abort);
    signal.removeEventListener("abort", onAbort);
    try {
      const failed = result.outcome === "failed";
      const keepVideo = failed && !secrets.size && input.evidenceOutput;
      const evidence = await evidenceCapture?.finish(failed, secrets.size > 0).catch(() => ({
        files: [], issues: ["Browser evidence could not be finalized."]
      }));
      if (evidence) result.evidence = evidence;
      if (recording && "finish" in recording) {
        const video = await recording.finish(keepVideo ? resolve(keepVideo, "evidence", result.id, "failure.webm") : undefined);
        if (video.saved) (result.evidence ??= { files: [], issues: [] }).files.push("failure.webm");
        if (video.issue) (result.evidence ??= { files: [], issues: [] }).issues.push(video.issue);
      } else if (recording && keepVideo) {
        (result.evidence ??= { files: [], issues: [] }).issues.push(recording.issue);
      }
    } finally {
      if (!signal.aborted) controller.abort(new StudioError("cancelled", "Run finished."));
      await browser?.close().catch(() => undefined);
    }
  }
  const requested = await screenshots.publish(result.steps, secrets.size > 0);
  if (requested) {
    const evidence = result.evidence ??= { files: [], issues: [] };
    evidence.files.push(...requested.files);
    evidence.issues.push(...requested.issues);
    const failedCapture = result.steps.find(s => s.action === "takeScreenshot" && s.status === "failed");
    if (failedCapture && result.outcome === "passed") { result.outcome = "blocked"; result.reason = failedCapture.reason; }
  }
  const orderedSecrets = [...secrets].sort((a, b) => b.length - a.length);
  const steps = result.steps.map(step => {
    const safe = { ...step };
    if (safe.locatorFallback) {
      safe.locatorFallback = { ...safe.locatorFallback, primary: { ...safe.locatorFallback.primary }, used: { ...safe.locatorFallback.used } };
    }
    for (const secret of orderedSecrets) {
      for (const field of ["target", "reason", "expected", "actual"] as const) {
        const value = safe[field];
        if (typeof value === "string") safe[field] = value.replaceAll(secret, "[REDACTED]");
      }
      if (safe.casePath) safe.casePath = safe.casePath.map(id => id.replaceAll(secret, "[REDACTED]"));
      if (safe.keywordPath) safe.keywordPath = safe.keywordPath.map(id => id.replaceAll(secret, "[REDACTED]"));
      if (safe.locatorFallback) {
        for (const spec of [safe.locatorFallback.primary, safe.locatorFallback.used]) spec.value = spec.value.replaceAll(secret, "[REDACTED]");
      }
    }
    if (safe.locatorFallback && (safe.target !== step.target ||
        safe.locatorFallback.primary.value !== step.locatorFallback!.primary.value ||
        safe.locatorFallback.used.value !== step.locatorFallback!.used.value)) delete safe.locatorFallback.revision;
    return safe;
  });
  const reason = orderedSecrets.reduce((value, secret) => value?.replaceAll(secret, "[REDACTED]"), result.reason);
  return { ...result, reason, steps };
}
