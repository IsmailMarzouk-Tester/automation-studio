import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { basename } from "node:path";
import type { Page } from "playwright";
import { parseProject } from "../core/project.ts";
import type { Mobile, Windows, Result, WS } from "../core/model.ts";
import { makeWebUI } from "./web-ui.ts";
import { createSteps } from "./steps.ts";
import { webChecks } from "../studio/keyword-signatures.ts";
import inspect from "../../fixtures/profile/Test Cases/Inspect Form and Windows.ts";
import { renderHtml, renderJUnit } from "../reporter/report.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const base = "https://fixture.test/healthy";
function controls() {
  const ids = ["note", "topics", "openDetails", "attachment", "filename"];
  const objects = Object.fromEntries(ids.map(value => ["controls/" + value, { kind: "testId", value }]));
  const project = parseProject({ schemaVersion: 1, name: "Web checks",
    profiles: { qa: { baseUrl: base, timeoutMs: 130 } }, objects }, "qa");
  project.root = fileURLToPath(new URL("../../fixtures/profile/", import.meta.url));
  const result: Result = { schemaVersion: 1, id: "checks", test: "Controls", startedAt: "", profile: "qa",
    outcome: "passed", browser: "msedge", steps: [] };
  const opts = [{ label: "Web", value: "web", selected: false }, { label: "API", value: "api", selected: false }];
  const state = { focused: false, file: "", count: 1, value: "Original", visible: "visible" };
  let viewport = { width: 800, height: 600 };
  const pages: Page[] = [];
  function add(url: string, title: string) {
    const page = {
      goto: async (path: string) => { url = path; return { ok: () => true }; },
      context: () => ({ pages: () => [...pages] }), isClosed: () => !pages.includes(page),
      url: () => url, title: async () => title,
      close: async () => { pages.splice(pages.indexOf(page), 1); },
      setViewportSize: async (next: typeof viewport) => { viewport = next; }, evaluate: async () => viewport,
      getByTestId: (id: string) => ({
        evaluate: async (fn: (node: unknown, arg: unknown) => unknown, key: unknown) => {
          if (!state.count) throw Object.assign(new Error("Missing"), { name: "TimeoutError" });
          return fn({ localName: id === "topics" ? "select" : "input", options: opts,
            matches: (selector: string) => selector === ":focus" && state.focused,
            getBoundingClientRect: () => ({ height: 24, width: 120 }),
            ownerDocument: { defaultView: { getComputedStyle: () => ({ getPropertyValue: (prop: string) => prop === "visibility" ? state.visible : "" }) } }
          }, key);
        },
        count: async () => state.count,
        innerText: async () => state.file, inputValue: async () => state.value,
        focus: async () => { state.focused = true; }, blur: async () => { state.focused = false; },
        click: async () => { add(base + "/controls/popup", "Details window"); },
        selectOption: async ({ value }: { value: string }) => opts.forEach(option => { option.selected = option.value === value; }),
        setInputFiles: async (file: string | []) => { state.file = typeof file === "string" ? basename(file) : ""; }
      })
    } as unknown as Page;
    pages.push(page);
    return page;
  }
  const initial = add(base + "/controls", "Controls");
  const controller = new AbortController();
  const web = makeWebUI(async () => initial, {} as WS, {} as Mobile, {} as Windows, project,
    createSteps(result, controller.signal, () => []), new Set(), controller.signal,
    { call: async () => {}, callKeyword: async () => {} }, async () => {});
  return { web, result, opts, state, pages, add, controller };
}

test("the browser journey exercises every v8 action against controlled page and locator interfaces", async () => {
  const { web, result, pages } = controls();
  await inspect(web, {});
  assert.deepEqual(Object.keys(webChecks).filter(name => !result.steps.some(step => step.action === name)), []);
  assert.ok(result.steps.every(s => s.status === "passed"));
  assert.equal(pages.length, 1);
});

test("absent and duplicate options cannot falsely pass a negative selection assertion", async () => {
  const { web, result, opts } = controls();
  const target = "controls/topics";
  await assert.rejects(web.verifyOptionNotSelectedByLabel(target, "Unknown"), /actual value differed/);
  assert.equal(result.steps.at(-1)?.actual, 'label "Unknown" absent');
  opts.push({ ...opts[0], selected: true });
  await assert.rejects(web.verifyOptionSelectedByValue(target, "web"), /actual value differed/);
  const last = result.steps.at(-1)!;
  assert.equal(last.actual, 'value "web" ambiguous (2 matches)');
  assert.equal(last.expected, 'value "web" selected');
  result.outcome = "failed";
  assert.match(renderHtml(result), /ambiguous \(2 matches\)/);
  assert.match(renderJUnit(result), /ambiguous \(2 matches\)/);
  await assert.rejects(web.verifyOptionNotPresentByLabel("controls/note", "Missing"), /native HTML select/);
  assert.equal(result.steps.at(-1)?.failureOutcome, "invalid");
});

test("delayed changes and multi-select values preserve their order, including an empty value", async () => {
  const { web, opts } = controls();
  const target = "controls/topics";
  opts.push({ label: "All", value: "", selected: true });
  const timer = setTimeout(() => { opts[1].selected = true; }, 8);
  try { await web.verifyOptionSelectedByValue(target, "api"); } finally { clearTimeout(timer); }
  assert.deepEqual(await web.getSelectedOptionValues(target), ["api", ""]);
  await web.verifySelectedOptionCount(target, 2);
  await web.verifyOptionPresentByValue(target, "");
  await assert.rejects(web.verifyOptionCount(target, 1.5), /whole number/);
});

test("invalid CSS, text and dimensions are distinct from mismatches, and missing controls cannot pass focus checks", async () => {
  const { web, state, result } = controls();
  const target = "controls/note";
  await assert.rejects(web.getCssValue(target, "unknown"), /no computed/);
  await assert.rejects(web.verifyCssValue(target, "color: red", "red"), /property name/);
  await assert.rejects(web.verifyTagName(target, "<div>"), /tag name/);
  await assert.rejects(web.verifyValueNotContains(target, ""), /non-empty/);
  await assert.rejects(web.verifyViewportSize(0, 720), /dimensions/);
  await assert.rejects(web.verifyElementCount(target, -1), /whole number/);
  assert.ok(result.steps.every(s => s.failureOutcome === "invalid"));
  await assert.rejects(web.verifyViewportSize(1024, 800), /actual value differed/);
  assert.deepEqual([result.steps.at(-1)?.expected, result.steps.at(-1)?.actual], ["1024 × 800", "800 × 600"]);
  state.count = 0;
  await web.verifyElementCount(target, 0);
  await assert.rejects(web.verifyElementNotFocused(target), /Timed out/);
});

test("window URL switching stays within a profile, rejects ambiguity and protects the last open window", async () => {
  const { web, add, pages, controller } = controls();
  await assert.rejects(web.closeWindow(), /last window/);
  await assert.rejects(web.switchToWindowUrl("/../other"), /leaves the profile/);
  add(base + "/detail", "A");
  add(base + "/detail", "B");
  await assert.rejects(web.switchToWindowUrl("/detail"), /Multiple/);
  assert.equal(await web.getWindowIndex(), 0);
  assert.equal(pages.length, 3);
  controller.abort();
  await assert.rejects(web.closeWindow());
  assert.equal(pages.length, 3);
});
