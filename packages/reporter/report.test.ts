import assert from "node:assert/strict";
import test from "node:test";
import type { Result } from "../core/model.ts";
import { renderHtml, renderJUnit } from "./report.ts";

const copied: Result = {
  schemaVersion: 1, id: "run-fixture", startedAt: "2026-11-22T00:00:00.000Z",
  profile: "test", browser: "chrome", test: 'Profile "Save" & Settings.ts', outcome: "failed",
  reason: 'Wrong value <b>',
  steps: [{ action: "verifyValue", target: "profile/name", status: "failed", durationMs: 42,
    expected: "Name & role", actual: "<script>placeholder</script>" }]
};

test("a mixed retry report highlights the most recent persistent failure before a recovered comparison", () => {
  const passed: Result = { ...copied, outcome: "passed", steps: [] };
  const recent: Result = { ...copied, steps: [{ ...copied.steps[0], actual: "Still wrong" }] };
  const suite = { schemaVersion: 1 as const, id: "a188f5f5-a7dc-4e08-8c14-356152aaa000" as const, name: "Mixed retries", browser: "chrome" as const, profile: "test",
    startedAt: copied.startedAt, project: "Reporter fixture", excludedDrafts: [], outcome: "failed" as const, cases: [
      { test: "Recovered.ts", outcome: "flaky" as const, row: null, attempts: [copied, passed] },
      { test: "Still failing.ts", outcome: "failed" as const, row: null, attempts: [copied, recent] }
    ] };
  const html = renderHtml(suite);
  const highlight = html.match(/<section class="failed-check">([\s\S]*?)<\/section>/)?.[1] ?? "";
  assert.match(highlight, /href="#case-1-attempt-1"/);
  assert.match(highlight, /Still wrong/);
  assert.match(html, /id="case-0-attempt-0"/);
  assert.match(renderHtml({ ...suite, outcome: "flaky", cases: [suite.cases[0]] }), /<h2>Failed attempt before recovery<\/h2>/);
});

test("failed assertions appear in HTML and JUnit without becoming markup", () => {
  const html = renderHtml(copied);
  const junit = renderJUnit(copied);
  for (const report of [html, junit]) {
    assert.match(report, /Name &amp; role/);
    assert.match(report, /&lt;script&gt;placeholder&lt;\/script&gt;/);
    assert.doesNotMatch(report, /<script>/);
  }
  assert.match(junit, /tests="1" failures="1" errors="0" skipped="0"/);
  assert.match(junit, /<failure message="Wrong value &lt;b&gt;">/);
});

test("JUnit distinguishes environment errors from an assertion failure and strips XML control characters", () => {
  const report = renderJUnit({ ...copied, outcome: "blocked", steps: [], reason: "Missing browser\u0000" });
  assert.match(report, /failures="0" errors="1"/);
  assert.match(report, /<error message="Missing browser">/);
  assert.doesNotMatch(report, /\u0000/);
});

test("HTML counts executed cases and retries separately from listener and draft entries", () => {
  const passed: Result = { ...copied, id: "retry", outcome: "passed", steps: [] };
  const suite = { schemaVersion: 1 as const, id: "33e99ab1-cf56-447f-9366-34ec426157b1" as const, profile: "test", browser: "chrome" as const, name: "Review suite",
    startedAt: copied.startedAt, project: "Reporter fixture", excludedDrafts: ["Draft.ts"], outcome: "flaky" as const,
    listeners: [{ listener: "cleanup", phase: "afterSuite" as const, outcome: "passed" as const }],
    cases: [{ test: "Save.ts", outcome: "flaky" as const, row: 1, attempts: [copied, passed] }] };
  const html = renderHtml(suite);
  for (const [name, count] of [["Test cases", 1], ["Executed", 1], ["Attempts", 2], ["Retries", 1], ["Flaky", 1]]) {
    assert.ok(html.includes("<dt>" + name + "</dt><dd>" + count + "</dd>"));
  }
  assert.match(html, /href="#case-0-attempt-0"/);
  assert.match(html, /id="case-0-attempt-0" open/);
  assert.match(html, /<dt>Expected<\/dt><dd><code>&quot;Name &amp; role/);
  const empty = renderHtml({ ...suite, cases: [], outcome: "no-tests", reason: "Empty selection" });
  assert.match(empty, /<dt>Test cases<\/dt><dd>0<\/dd>/);
  assert.match(empty, /<dt>Attempts<\/dt><dd>0<\/dd>/);
  assert.doesNotMatch(empty, /<h2>Failed check<\/h2>/);
});
