import assert from "node:assert/strict";
import type { Page } from "playwright";
import type { Mobile, Windows, Result, WS } from "../core/model.ts";
import { parseProject } from "../core/project.ts";
import { makeWebUI } from "./web-ui.ts";
import { createSteps } from "./steps.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

test("page loads use the profile's separate deadline and report timeouts without echoing the URL", async () => {
  for (const navigationTimeoutMs of [undefined, 5000]) {
    const profile = { baseUrl: "https://fixture.test", timeoutMs: 1200, navigationTimeoutMs };
    const project = parseProject({ name: "Deadline", schemaVersion: 1, profiles: { test: profile }, objects: {} }, "test");
    const result: Result = { schemaVersion: 1, id: "test", startedAt: "", test: "navigation", profile: "test", browser: "chrome", outcome: "blocked", steps: [] };
    const signal = new AbortController().signal;
    const limits: number[] = [];
    const navigate = async (options: { timeout: number }) => {
      limits.push(options.timeout);
      throw Object.assign(new Error("Navigation to /hidden-path?private=value timed out"), { name: "TimeoutError" });
    };
    const page = { goto: (_address: string, options: { timeout: number }) => navigate(options),
      goBack: navigate, goForward: navigate, reload: navigate } as unknown as Page;
    const web = makeWebUI(async () => page, {} as WS, {} as Mobile, {} as Windows, project, createSteps(result, signal, () => []), new Set(), signal,
      { call: async () => {}, callKeyword: async () => {} }, async () => {});
    const budget = navigationTimeoutMs ?? 1200;
    for (const operation of [() => web.openBrowser("/"), () => web.navigateToUrl("/test"), web.back, web.forward, web.reload]) {
      await assert.rejects(operation(), new RegExp("DOMContentLoaded within " + budget + " ms"));
    }
    assert.deepEqual(limits, Array(5).fill(budget));
    assert.ok(!JSON.stringify(result.steps).includes("hidden-path"));
  }
});
