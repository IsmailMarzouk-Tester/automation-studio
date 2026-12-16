import { createRequire } from "node:module";
import { readProject } from "../core/project.ts";
import { StudioError } from "../core/model.ts";
import { browserNames, launchBrowser } from "../engine-web/browser.ts";
import type { BrowserName } from "../engine-web/browser.ts";
import { sampleApp } from "../engine-desktop/windows.ts";
import { createFixtureService } from "../../fixtures/profile/api-fixture.ts";

export const targets = ["web", "api", "android", "windows"] as const;
export type ReadinessTarget = typeof targets[number];
type Status = "passed" | "blocked" | "invalid" | "skipped";
type Check = { name: string; status: Status; detail: string };
export type ReadinessRequest = { profile: string; target: string; browser: string; checkUrl: boolean };
type Probe = { browser: (name: BrowserName) => Promise<{ version(): string; close(): Promise<void> }>; fetch: typeof fetch;
  driver: (target: "android" | "windows") => boolean };

function hasDriver(target: "android" | "windows") {
  const pkg = target === "android" ? "../engine-mobile/package.json" : "../engine-desktop/package.json";
  try { createRequire(new URL(pkg, import.meta.url)).resolve("webdriverio"); return true; } catch { return false; }
}
const defaults: Probe = { browser: launchBrowser, fetch: (...args) => fetch(...args), driver: hasDriver };
async function statusBody(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing status body");
  let length = 0;
  const decoder = new TextDecoder();
  let data = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 32768) throw new Error("Status body too large");
      data += decoder.decode(value, { stream: true });
    }
    return JSON.parse(data + decoder.decode());
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

export async function checkReadiness(manifest: string, options: ReadinessRequest, demo: boolean, probe: Probe = defaults) {
  const checks: Check[] = [];
  function add(name: string, status: Status, detail: string) { checks.push({ name, status, detail }); }
  function result() {
    const outcome = checks.some(c => c.status === "invalid") ? "invalid" : checks.some(c => c.status === "blocked") ? "blocked" : "passed";
    return { schemaVersion: 1, target: options.target, profile: options.profile, demo, outcome, checks } as const;
  }
  add("Node.js", Number(process.versions.node.split(".")[0]) >= 24 ? "passed" : "blocked", process.version + " (requires Node 24 or later)");
  if (!targets.includes(options.target as ReadinessTarget) || options.target === "web" && !browserNames.includes(options.browser as BrowserName)) {
    add("Selection", "invalid", "Choose web, api, android or windows and a supported web browser."); return result();
  }
  let project;
  try { project = await readProject(manifest, options.profile); }
  catch (error) { add("Project and profile", "invalid", error instanceof StudioError ? error.message : "Could not read this project."); return result(); }
  add("Project and profile", "passed", project.name + " / " + options.profile);
  if (options.target === "web") {
    try {
      const browser = await probe.browser(options.browser as BrowserName);
      let detail;
      try { detail = options.browser + " " + browser.version(); } finally { await browser.close(); }
      add("Browser launch", "passed", detail);
    } catch (error) { add("Browser launch", "blocked", error instanceof StudioError ? error.message : "Could not start or close the selected browser."); }
  }
  const signal = AbortSignal.timeout(Math.min(5000, project.profile.runTimeoutMs));
  if (options.target === "windows" || options.target === "android") {
    const platform = options.target;
    const target = project.profile[platform];
    const reserved = platform === "windows" ? project.profile.windows?.app === sampleApp : project.profile.android?.udid === "studio-fixture-android";
    if (!target) { add("Native target", "invalid", "The profile needs a configured " + platform + " target."); return result(); }
    const validDemo = /^https:\/\/studio-fixture\.test\/(healthy|broken)$/.test(project.profile.baseUrl) &&
      (platform !== "android" || project.profile.android?.appPackage === "test.studio.fixture");
    if (reserved !== demo || demo && !validDemo) {
      add("Native target", "blocked", "Select the matching sample profile with demo enabled or a real device profile with demo disabled."); return result();
    }
    add("Native target", "passed", demo ? "Built-in " + platform + " simulator" : "Configured " + platform + " target");
    if (demo) { add("Appium server", "skipped", "The simulated target runs in this process."); return result(); }
    if (probe.driver(platform)) add("WebdriverIO", "passed", "The platform adapter can resolve the workspace package.");
    else add("WebdriverIO", "blocked", "Install the workspace WebdriverIO dependency for " + platform + ".");
    const url = new URL(target.serverUrl);
    url.pathname = url.pathname.replace(/\/?$/, "/status");
    try {
      const response = await probe.fetch(url, { method:"GET", redirect:"manual", credentials:"omit", signal });
      if (!response.ok) {
        await response.body?.cancel();
        add("Appium server", "blocked", "Status endpoint returned HTTP " + response.status + ".");
      } else {
        const body = await statusBody(response);
        const ready = body?.value?.ready === true;
        add("Appium server", ready ? "passed" : "blocked", ready ? "Server reports ready. Device and application playback require a test run." : "The status endpoint did not report ready.");
      }
    } catch { add("Appium server", "blocked", "Could not read a valid Appium status response within the deadline."); }
    return result();
  }
  if (!options.checkUrl) { add("Application URL", "skipped", "Select the URL check to probe this profile."); return result(); }
  try {
    let response: Response;
    if (demo) {
      const url = new URL(project.profile.baseUrl);
      if (url.origin !== "https://studio-fixture.test") { add("Application URL", "invalid", "Demo mode requires the synthetic fixture host."); return result(); }
      response = await createFixtureService()(new Request(url));
    } else {
      response = await probe.fetch(project.profile.baseUrl, { method: "HEAD", signal, redirect: "manual", credentials: "omit" });
    }
    await response.body?.cancel();
    add("Application URL", response.ok ? "passed" : "blocked", (demo ? "In-process fixture returned HTTP " : "Unauthenticated HEAD returned HTTP ") + response.status + ".");
  } catch { add("Application URL", "blocked", "The selected application endpoint could not be reached within the deadline."); }
  return result();
}

