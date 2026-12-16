import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { browserLaunchError } from "../engine-web/browser.ts";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkReadiness } from "./readiness.ts";
import type { ReadinessRequest } from "./readiness.ts";
import { StudioError } from "../core/model.ts";
import { StudioSession } from "../studio/session.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const root = fileURLToPath(new URL("../../", import.meta.url));
const fixture = (folder: string) => join(root, "fixtures", folder, "project.studio.json");
const options: ReadinessRequest = { profile: "healthy", target: "api", browser: "chromium", checkUrl: false };
const noProbes = { browser: async (): Promise<never> => { throw Error("Unexpected browser"); },
  fetch: async (): Promise<never> => { throw Error("Unexpected network request"); },
  driver: (): boolean => { throw Error("Unexpected driver lookup"); } };
const realUrl = "https://qa.example.test/staging";
const windows = { serverUrl: "http://appium.example.test:4723/wd/hub/", app: "Studio.Settings.QA" };
async function withProfile(run: (manifest: string) => Promise<void>) {
  const parent = join(root, "runs");
  await mkdir(parent, { recursive: true });
  const folder = await mkdtemp(join(parent, "readiness-"));
  try {
    await mkdir(join(folder, "Profiles"));
    await mkdir(join(folder, "Object Repository"));
    const manifest = join(folder, "project.studio.json");
    await writeFile(manifest, JSON.stringify({ schemaVersion: 1, name: "Readiness QA" }));
    await writeFile(join(folder, "Profiles", "healthy.json"), JSON.stringify({ baseUrl: realUrl, windows }));
    await run(manifest);
  } finally { await rm(folder, { recursive: true, force: true }); }
}

test("browser startup messages distinguish a denied process from a missing executable and suppress private paths", () => {
  for (const [reason, expected] of [["socket() failed: Operation not permitted", /host denied/],
    ["Executable doesn't exist at /private/profile/chromium", /executable is missing/],
    ["Chromium distribution 'chrome' is not found", /executable is missing/], ["unexpected /private/temp", /Could not launch/]] as const) {
    const error = browserLaunchError("chromium", new Error(reason));
    assert.equal(error.outcome, "blocked");
    assert.match(error.message, expected);
    assert.doesNotMatch(error.message, /private/);
  }
});

test("doctor exposes passed, invalid and blocked results through CLI exit codes and JSON", () => {
  for (const [args, code, outcome] of [[["--target", "api", "--demo", "--check-url"], 0, "passed"],
    [["--target", "other"], 2, "invalid"], [["--target", "windows", "--project", fixture("windows")], 3, "blocked"]] as const) {
    const child = spawnSync(process.execPath, ["packages/cli/cli.ts", "doctor", "--json", ...args], { cwd: root, encoding: "utf8", timeout: 10000 });
    assert.equal(child.status, code, child.stderr);
    const result = JSON.parse(child.stdout);
    assert.equal(result.schemaVersion, 1);
    assert.equal(result.outcome, outcome);
    assert.ok(Array.isArray(result.checks));
  }
});

test("web readiness starts the selected browser, records its version and closes it", async () => {
  const actions: string[] = [];
  const result = await checkReadiness(fixture("profile"), { ...options, target: "web", browser: "msedge" }, true, {
    ...noProbes, browser: async name => { actions.push(name); return {
      version: () => { actions.push("version"); return "145.0"; }, close: async () => { actions.push("close"); }
    }; }
  });
  assert.equal(result.outcome, "passed");
  assert.equal(result.checks.find(c => c.name === "Browser launch")?.detail, "msedge 145.0");
  assert.deepEqual(actions, ["msedge", "version", "close"]);
  assert.equal(result.checks.at(-1)?.status, "skipped");
});

test("failed launch or browser cleanup blocks readiness and preserves the classified cause", async () => {
  const req = { ...options, target: "web" };
  const blocked = await checkReadiness(fixture("profile"), req, false, { ...noProbes,
    browser: async () => { throw new StudioError("blocked", "The host denied chromium permission to start its browser process."); } });
  assert.equal(blocked.outcome, "blocked");
  assert.match(blocked.checks[2].detail, /host denied/);
  let closed = 0;
  for (const failVersion of [true, false]) {
    const result = await checkReadiness(fixture("profile"), req, false, { ...noProbes, browser: async () => ({
      version: () => { if (failVersion) throw Error("Private path"); return "1"; },
      close: async () => { closed++; if (!failVersion) throw Error("Private path"); }
    }) });
    assert.equal(result.outcome, "blocked");
    assert.doesNotMatch(JSON.stringify(result), /Private path/);
  }
  assert.equal(closed, 2);
});

test("target, profile and native configuration errors stop before device or browser access", async () => {
  for (const req of [{ ...options, target: "unknown" }, { ...options, target: "web", browser: "other" },
    { ...options, profile: "../outside" }, { ...options, target: "windows" }]) {
    assert.equal((await checkReadiness(fixture("profile"), req, false, noProbes)).outcome, "invalid");
  }
});

test("Studio session checks the active native sample and keeps device and simulator profiles separate", async () => {
  for (const target of ["windows", "android"]) {
    const session = new StudioSession();
    await assert.rejects(session.readiness({ ...options, target }), /Open a project first/);
    await session.openProject(join(root, "fixtures", target), true);
    const report = await session.readiness({ ...options, target });
    assert.equal(report.outcome, "passed");
    assert.equal(report.checks.at(-1)?.status, "skipped");
    assert.match(report.checks.at(-2)!.detail, /simulator/);
    const mixed = await checkReadiness(fixture(target), { ...options, target }, false, noProbes);
    assert.equal(mixed.outcome, "blocked");
  }
  await withProfile(async manifest => {
    const mixed = await checkReadiness(manifest, { ...options, target: "windows" }, true, noProbes);
    assert.equal(mixed.outcome, "blocked");
  });
});

test("API readiness defaults to no network and opt-in fixture checks stay in process", async () => {
  const skipped = await checkReadiness(fixture("profile"), options, false, noProbes);
  assert.equal(skipped.outcome, "passed");
  assert.equal(skipped.checks.at(-1)?.status, "skipped");
  const sampled = await checkReadiness(fixture("profile"), { ...options, checkUrl: true }, true, noProbes);
  assert.equal(sampled.outcome, "passed");
  assert.match(sampled.checks.at(-1)!.detail, /fixture returned HTTP 200/);
  await withProfile(async manifest => {
    assert.equal((await checkReadiness(manifest, { ...options, checkUrl: true }, true, noProbes)).outcome, "invalid");
  });
});

test("URL probe uses one unauthenticated HEAD at the configured URL with no redirects", () => withProfile(async manifest => {
  for (const status of [204, 302, 401, 405]) {
    const seen: [string, RequestInit | undefined][] = [];
    const result = await checkReadiness(manifest, { ...options, checkUrl: true }, false, { ...noProbes,
      fetch: async (url, init) => {
        seen.push([String(url), init]);
        return new Response(null, { status, headers: { location: "https://private-redirect.example", "set-cookie": "private-cookie" } });
      } });
    assert.equal(seen.length, 1);
    const [url, init] = seen[0];
    assert.equal(url, realUrl);
    assert.equal(init?.method, "HEAD");
    assert.equal(init?.redirect, "manual");
    assert.equal(init?.credentials, "omit");
    assert.ok(init?.signal instanceof AbortSignal);
    assert.equal(result.outcome, status === 204 ? "passed" : "blocked");
    assert.match(result.checks.at(-1)!.detail, new RegExp(String(status)));
    assert.doesNotMatch(JSON.stringify(result), /private-/);
  }
}));

test("native readiness reads Appium status at the configured base path independently of client availability", () => withProfile(async manifest => {
  for (const hasDriver of [true, false]) {
    const requests: string[] = [];
    const drivers: string[] = [];
    const report = await checkReadiness(manifest, { ...options, target: "windows" }, false, { ...noProbes,
      driver: target => { drivers.push(target); return hasDriver; }, fetch: async (url, init) => {
        requests.push(String(init?.method) + " " + String(url));
        return Response.json({ value: { ready: true } });
      } });
    assert.deepEqual(requests, ["GET http://appium.example.test:4723/wd/hub/status"]);
    assert.deepEqual(drivers, ["windows"]);
    assert.equal(report.outcome, hasDriver ? "passed" : "blocked");
    assert.equal(report.checks.at(-1)?.status, "passed");
  }
}));

test("unavailable, busy, malformed and oversized Appium responses are blocked without disclosing server data", () => withProfile(async manifest => {
  for (const makeResponse of [() => Response.json({ value: { ready: false } }), () => new Response("private-data"),
    () => new Response("private-data".repeat(5000)), () => new Response("private-data", { status: 503 }),
    () => { throw Error("private-data"); }]) {
    const report = await checkReadiness(manifest, { ...options, target: "windows" }, false, { ...noProbes,
      driver: () => true, fetch: async () => makeResponse() });
    assert.equal(report.outcome, "blocked");
    assert.equal(report.checks.at(-1)?.status, "blocked");
    assert.doesNotMatch(JSON.stringify(report), /private-data/);
  }
}));

