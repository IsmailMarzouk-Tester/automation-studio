import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import type { Page } from "playwright";
import { parseProject } from "../core/project.ts";
import type { Mobile, Windows, Result, WS } from "../core/model.ts";
import { makeWebUI } from "./web-ui.ts";
import { createSteps } from "./steps.ts";
import { acceptsArgumentCount, isKeyword, usesTestObject } from "../studio/keyword-signatures.ts";
import { renderHtml } from "../reporter/report.ts";
import { authorTypeFile, authorTypes, renderCase } from "../core/test-source.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

function controls() {
  const project = parseProject({ schemaVersion: 1, name: "Controls", profiles: { test: { baseUrl: "https://fixture.test", timeoutMs: 160 } },
    objects: { note: { kind: "testId", value: "note" }, save: { kind: "testId", value: "removed", alternatives: [{ kind: "testId", value: "save" }] } } }, "test");
  const result: Result = { schemaVersion: 1, id: "form", startedAt: "", test: "Form", profile: "test", browser: "chrome", outcome: "passed", steps: [] };
  const state = { count: 1, enabled: true, editable: true, checked: false, text: "Profile saved for QA", attributes: new Map([["disabled", ""]]) };
  const signal = new AbortController().signal;
  const timeout = () => Object.assign(new Error("Missing"), { name: "TimeoutError" });
  const get = (id: string) => {
    const count = () => id === "removed" ? 0 : state.count;
    function present() { if (!count()) throw timeout(); }
    return {
      count: async () => count(),
      or: (other: { count(): Promise<number> }) => ({ count: async () => count() + await other.count() }),
      waitFor: async () => present(), inputValue: async () => { present(); return "Recorded"; },
      innerText: async () => { present(); return state.text; },
      getAttribute: async (name: string) => { present(); return state.attributes.get(name) ?? null; },
      isEnabled: async () => { present(); return state.enabled; }, isEditable: async () => { present(); return state.editable; },
      isChecked: async () => { present(); return state.checked; }
    };
  };
  const page = { getByTestId: get } as unknown as Page;
  const web = makeWebUI(async () => page, {} as WS, {} as Mobile, {} as Windows, project, createSteps(result, signal, () => []), new Set(), signal,
    { call: async () => {}, callKeyword: async () => {} }, async () => {});
  return { state, web, result };
}

test("Manual form checks read the input and wait for the observed control state", async () => {
  const { state, web, result } = controls();
  assert.equal(await web.getValue("note"), "Recorded");
  await web.verifyElementPresent("note");
  await web.verifyElementEnabled("note");
  await web.verifyElementEditable("note");
  await web.verifyElementNotChecked("note");
  state.editable = false;
  await web.verifyElementNotEditable("note");
  const timer = setTimeout(() => { state.enabled = false; }, 10);
  try { await web.verifyElementDisabled("note"); } finally { clearTimeout(timer); }
  state.count = 0;
  await web.verifyElementNotPresent("save");
  assert.equal(result.steps.length, 8);
  for (const step of result.steps) {
    assert.equal(step.status, "passed");
    assert.ok(usesTestObject(step.action));
    assert.ok(isKeyword(step.action));
    assert.ok(acceptsArgumentCount(step.action, 1));
  }
});

test("a still-present fallback fails absence and a missing input cannot satisfy a negative state", async () => {
  const { state, web, result } = controls();
  await assert.rejects(web.verifyElementNotPresent("save"), /actual value differed/);
  assert.equal(result.steps[0].expected, "0");
  assert.equal(result.steps[0].actual, "1");
  state.checked = true;
  await assert.rejects(web.verifyElementNotChecked("note"), /actual value differed/);
  assert.equal(result.steps[1].actual, "true");
  state.count = 0;
  await assert.rejects(web.verifyElementDisabled("note"), /Timed out/);
  await assert.rejects(web.verifyElementNotEditable("note"), /Timed out/);
  assert.match(renderHtml({ ...result, outcome: "failed" }), /verifyElementNotPresent/);
});

test("partial text checks poll dynamic content and report the actual text when a fragment is still present", async () => {
  const { state, web, result } = controls();
  const timer = setTimeout(() => { state.text = "تم حفظ الملف"; }, 15);
  try { await web.verifyTextContains("note", "حفظ"); } finally { clearTimeout(timer); }
  await web.verifyTextNotContains("note", "Error");
  await assert.rejects(web.verifyTextNotContains("note", "حفظ"), /actual value differed/);
  assert.equal(result.steps.at(-1)?.actual, "تم حفظ الملف");
  assert.equal(result.steps.at(-1)?.expected, 'Does not contain "حفظ"');
  await assert.rejects(web.verifyTextContains("note", ""), /non-empty/);
  state.count = 0;
  await assert.rejects(web.verifyTextNotContains("note", "Error"), /Timed out/);
});

test("attribute presence recognizes an empty boolean attribute and rejects a missing element", async () => {
  const { state, web, result } = controls();
  await web.verifyElementHasAttribute("note", "disabled");
  await web.verifyElementNotHasAttribute("note", "hidden");
  await assert.rejects(web.verifyElementNotHasAttribute("note", "disabled"), /actual value differed/);
  assert.equal(result.steps.at(-1)?.expected, "disabled absent");
  assert.equal(result.steps.at(-1)?.actual, "disabled present");
  state.attributes.delete("disabled");
  await web.verifyElementNotHasAttribute("note", "disabled");
  await assert.rejects(web.verifyElementHasAttribute("note", "bad name"), /without whitespace/);
  state.count = 0;
  await assert.rejects(web.verifyElementNotHasAttribute("note", "hidden"), /Timed out/);
});

test("the four checks have two Manual arguments and appear in the new portable test declaration", async () => {
  const current = await authorTypes();
  const previous = await readFile(new URL("../core/test-api-v4.d.ts", import.meta.url), "utf8");
  assert.equal(authorTypeFile, "test-api-v8.d.ts");
  assert.ok(renderCase("testCase").includes(authorTypeFile));
  for (const name of ["verifyTextContains", "verifyTextNotContains", "verifyElementHasAttribute", "verifyElementNotHasAttribute"] as const) {
    assert.ok(isKeyword(name) && usesTestObject(name) && acceptsArgumentCount(name, 2));
    assert.ok(!acceptsArgumentCount(name, 1));
    assert.ok(current.includes(name + "(") && !previous.includes(name + "("));
  }
});
