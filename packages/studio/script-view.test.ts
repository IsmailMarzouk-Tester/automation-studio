import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { analyzeScript, insertKeyword, insertVariable, moveKeyword, removeKeyword, updateKeywordArgument, updateKeywordArguments, updateVariable, wrapKeyword } from "./script-view.ts";
import { createSteps } from "../keywords/steps.ts";
import { makeWS } from "../keywords/ws.ts";
import { readProject } from "../core/project.ts";
import { fileURLToPath } from "node:url";
import type { Result, WS } from "../core/model.ts";
import { acceptsTextInput, signatures, usesTestObject, webChecks } from "./keyword-signatures.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

test("every new web command round trips through Manual, upgrades v7 and preserves adjacent code", () => {
  const original = 'import type { TestContext } from "../Include/studio/test-api-v7.d.ts";\n' +
    'export default async function demo(test: TestContext) {\n  // keep this note\n  await test.verifyTitle("Controls");\n}\n';
  const view = analyzeScript(original);
  const web = Object.keys(signatures).filter(name => !name.includes("."));
  assert.equal(web.length, 100);
  for (const [name, signature] of Object.entries(webChecks)) {
    const args = signature.map((type, index) => type === "number" ? 2 :
      acceptsTextInput(name, index) ? { input: "rowValue" } : "example");
    const next = insertKeyword(original, view.revision, 1, name, args);
    assert.ok(next.includes("test-api-v8.d.ts") && next.includes("// keep this note"), name);
    const added = analyzeScript(next).rows[1];
    assert.ok(added.kind === "keyword", name);
    assert.equal(added.name, name);
    assert.deepEqual(added.arguments.map(arg => arg.value), args);
    assert.equal(usesTestObject(name), !/Window|Viewport|Title|Url/.test(name), name);
  }
});

test("Manual recognizes only input references generated for the current receiver and text argument", () => {
  const original = 'import type { TestContext } from "../Include/studio/test-api-v6.d.ts";\n' +
    'export default async function demo(test: TestContext) {\n  await test.setText("name", "Fixed");\n}\n';
  const changed = updateKeywordArgument(original, analyzeScript(original).revision, 0, 1, { input: "displayName" });
  assert.equal(changed, original.replace("test-api-v6", "test-api-v8").replace('"Fixed"', 'test.inputText("displayName")'));
  const view = analyzeScript(changed);
  const row = view.rows[0];
  assert.ok(row.kind === "keyword");
  assert.deepEqual(row.arguments[1].value, { input: "displayName" });
  assert.equal(updateKeywordArguments(changed, view.revision, 0, ["login", "Fixed"]),
    original.replace("test-api-v6", "test-api-v8").replace('"name"', '"login"'));
  for (const replacement of ['other.inputText("displayName")', 'test.inputText(/*custom*/ "displayName")', 'test.inputText(key)'])
    assert.equal(analyzeScript(changed.replace('test.inputText("displayName")', replacement)).rows[0].kind, "code");
  assert.throws(() => insertKeyword(changed, view.revision, 0, "setText", ["name", { input: "a.b" }]), /signature/);
  assert.throws(() => insertKeyword(changed, view.revision, 0, "setEncryptedText", ["name", { input: "name" }]), /signature/);
  assert.throws(() => insertKeyword(changed, view.revision, 0, "click", [{ input: "id" }]), /signature/);
});

test("Manual JSON assertions preserve types through source, editing and API execution", async () => {
  let source = 'export default async web => {\n  await web.ws.sendRequest("records/create");\n}';
  for (const [field, value] of Object.entries({ active: false, note: null, amount: -1.25, label: "false", count: 0 })) {
    const view = analyzeScript(source);
    source = insertKeyword(source, view.revision, view.rows.length, "ws.verifyJsonValue", ["$." + field, value]);
  }
  const rows = analyzeScript(source);
  assert.deepEqual(rows.rows.slice(1).map(r => r.kind === "keyword" ? r.arguments[1].value : undefined), [false, null, -1.25, "false", 0]);
  const project = await readProject(fileURLToPath(new URL("../../fixtures/profile/project.studio.json", import.meta.url)), "healthy");
  const result = { steps: [] } as unknown as Result;
  const signal = new AbortController().signal;
  const ws = makeWS(project, createSteps(result, signal, () => []), signal, new Set(), () => project.profile.variables,
    async () => Response.json({ active: false, note: null, amount: -1.25, label: "false", count: 0 }));
  async function play(text: string) {
    const script = await import("data:text/javascript," + encodeURIComponent(text)) as { default(context: { ws: WS }): Promise<void> };
    await script.default({ ws });
  }
  await play(source);
  assert.equal(result.steps.filter(s => s.status === "passed").length, 6);
  const changed = updateKeywordArguments(source, rows.revision, 1, ["$.active", "false"]);
  await assert.rejects(play(changed), /Expected string, received boolean/);
  const wrong = analyzeScript(changed);
  assert.equal(updateKeywordArgument(changed, wrong.revision, 1, 1, false), source);
  for (const invalid of [NaN, Infinity, {}, []])
    assert.throws(() => insertKeyword(source, rows.revision, 1, "ws.verifyJsonValue", ["$.x", invalid]), /signature/);
  const computed = source.replace("-1.25", "- /* keep calculation */ 1.25");
  assert.equal(analyzeScript(computed).rows[3].kind, "code");
});

test("Manual edits literal WS steps inside a mixed test and preserves computed paths", async () => {
  const source = await readFile(new URL("../../fixtures/profile/Test Cases/API/Check Prepared Profile.ts", import.meta.url), "utf8");
  const view = analyzeScript(source);
  const record = view.rows.findIndex(row => row.kind === "keyword" && row.name === "ws.sendRequest");
  assert.ok(record >= 0);
  assert.equal(updateKeywordArgument(source, view.revision, record, 0, "records/read"), source.replace("records/create", "records/read"));
  assert.ok(view.rows.some(row => row.kind === "code" && row.text.includes("encodeURIComponent")));
  const added = insertKeyword(source, view.revision, record, "ws.verifyStatusCode", [201]);
  assert.ok(added.includes("await test.ws.verifyStatusCode(201);"));
  const foreign = source.replace("test.ws.sendRequest", "another.ws.sendRequest");
  assert.equal(analyzeScript(foreign).rows[record].kind, "code");
});

test("reads the real sample TypeScript test as editable keywords", async () => {
  const sample = new URL("../../fixtures/profile/Test Cases/Save Profile.ts", import.meta.url);
  const source = await readFile(sample, "utf8");
  const view = analyzeScript(source);
  assert.equal(view.diagnostic, undefined);
  assert.deepEqual(view.rows.map(row => row.kind === "keyword" ? row.name : row.kind),
    ["openBrowser", "setText", "click", "verifyText", "reload", "verifyValue"]);
});

test("an edit changes only the selected literal and preserves code, comments, CRLF and Unicode", () => {
  const source = [
    "import type { TestScript } from './model.ts';",
    "const test: TestScript = async (WebUI, vars) => {",
    "  // Keep this comment 🧪",
    "  if (vars.enabled) await WebUI.click('submit');",
    "  await WebUI.setText('name', /* keep comment */ 'أهلاً');",
    "  await WebUI.setText('name', String(vars.display));",
    "  const value = await WebUI.getText('name');",
    "};",
    "export default test;",
    ""
  ].join("\r\n");
  const view = analyzeScript(source);
  assert.equal(view.diagnostic, undefined);
  assert.deepEqual(view.rows.map(row => row.kind), ["code", "keyword", "code", "code"]);
  assert.equal(updateKeywordArgument(source, view.revision, 1, 1, "أهلاً"), source);
  const value = 'New "line"\n';
  const changed = updateKeywordArgument(source, view.revision, 1, 1, value);
  assert.equal(changed, source.replace("'أهلاً'", JSON.stringify(value)));
  const [_, kept] = analyzeScript(changed).rows;
  assert.ok(kept.kind === "keyword");
  assert.equal(kept.arguments[1].value, value);
  assert.throws(() => updateKeywordArgument(changed, view.revision, 1, 1, "stale"), /script changed/i);
  assert.throws(() => updateKeywordArgument(source, view.revision, 1, 1, 14), /literal type/);
  assert.throws(() => updateKeywordArgument(source, view.revision, 0, 0, "opaque"), /unavailable/);
});

test("marks unknown methods, optional calls and computed values as opaque", () => {
  const source = [
    "export default async web => {",
    "  await web.click?.('submit');",
    "  await web.unknown('target');",
    "  await web.click(`button-${state}`);",
    "  await web.click('button');",
    "};"
  ].join("\n");
  assert.deepEqual(analyzeScript(source).rows.map(row => row.kind), ["code", "code", "code", "keyword"]);
});

test("a script with a syntax error remains a single unmodified code block", () => {
  const source = "export default async web => { await web.click( ; }";
  const view = analyzeScript(source);
  assert.ok(view.diagnostic);
  assert.deepEqual(view.rows, [{ kind: "code", start: 0, end: source.length, text: source }]);
});

test("inserts in an empty test and edits only source ranges for add, move and remove", () => {
  const start = "export default async web => {\r\n};\r\n";
  let source = insertKeyword(start, analyzeScript(start).revision, 0, "openBrowser", ["/"]);
  assert.equal(source, "export default async web => {\r\n  await web.openBrowser(\"/\");\r\n};\r\n");
  source = insertKeyword(source, analyzeScript(source).revision, 1, "verifyTitle", ["Profile"]);
  source = source.replace('  await web.verifyTitle', '  // retained\r\n  await web.verifyTitle');
  const view = analyzeScript(source);
  const moved = moveKeyword(source, view.revision, 1, 0);
  assert.equal(moved, "export default async web => {\r\n  await web.verifyTitle(\"Profile\");\r\n  // retained\r\n  await web.openBrowser(\"/\");\r\n};\r\n");
  const removed = removeKeyword(moved, analyzeScript(moved).revision, 0);
  assert.equal(removed, moved.replace('await web.verifyTitle("Profile");', ""));
  assert.throws(() => insertKeyword(source, view.revision, 0, "click", [false]), /keyword signature/);
});

test("refuses to move across custom code or remove it from Manual view", () => {
  const source = "export default async web => { await web.openBrowser('/'); prepare(); await web.verifyTitle('Test'); };";
  const { revision } = analyzeScript(source);
  assert.throws(() => moveKeyword(source, revision, 2, 0), /custom code/);
  assert.throws(() => removeKeyword(source, revision, 1), /custom code/);
});
test("supports one-argument and JSON-input calls in Manual view", () => {
  const source = 'export default async function test(web: any) {\n  await web.callTestCase("Reusable/Update Name.ts");\n}';
  const view = analyzeScript(source);
  assert.equal(view.rows[0]?.kind, "keyword");
  const updated = insertKeyword(source, view.revision, 1, "callTestCase", ["Reusable/Verify Name.ts", '{"displayName":"Nested"}']);
  const next = analyzeScript(updated);
  assert.deepEqual(next.rows.map(row => row.kind === "keyword" ? row.arguments.map(arg => arg.value) : null),
    [["Reusable/Update Name.ts"], ["Reusable/Verify Name.ts", '{"displayName":"Nested"}']]);
});

test("renders nested control flow and edits only the selected branch", () => {
  const source = [
    "export default async (web, vars) => {",
    "  if (vars.enabled) {",
    "    for (const text of ['Hello']) {",
    "      await web.verifyTitle('Profile'); // retain this",
    "    }",
    "  } else {",
    "    try { await web.click('a') } catch (error) { await web.click('b'); } finally {}",
    "  }",
    "  await web.reload();",
    "};"
  ].join("\r\n");
  const view = analyzeScript(source);
  assert.equal(view.diagnostic, undefined);
  assert.deepEqual(view.rows.filter(row => row.kind === "keyword").map(row => [row.name, row.depth ?? 0]),
    [["verifyTitle", 2], ["click", 2], ["click", 2], ["reload", 0]]);
  const check = view.rows.findIndex(row => row.kind === "keyword" && row.name === "verifyTitle");
  const edited = updateKeywordArgument(source, view.revision, check, 0, "Updated");
  assert.equal(edited, source.replace("'Profile'", '"Updated"'));
  assert.throws(() => moveKeyword(source, view.revision, check, view.rows.length - 1), /across custom code/);
  const close = view.rows.findIndex(row => row.kind === "block" && row.label === "Try" && row.closes);
  const inserted = insertKeyword(source, view.revision, close, "reload", []);
  assert.match(inserted, /try \{ await web\.click\('a'\) \r\n {6}await web\.reload\(\);\r\n {4}\} catch/);
  assert.equal(analyzeScript(inserted).diagnostic, undefined);
});

test("protects shadowed WebUI calls and wraps literal steps without changing other statements", () => {
  const source = [
    "export default async (web, vars) => {",
    "  if (vars.enabled) { const web = {}; await web.click('other'); }",
    "  /* keep */ await web.verifyTitle('Profile');",
    "};"
  ].join("\n");
  const view = analyzeScript(source);
  assert.deepEqual(view.rows.map(row => row.kind), ["code", "keyword"]);
  const wrapped = wrapKeyword(source, view.revision, 1, { kind: "repeat", times: 2 });
  assert.equal(wrapped, source.replace("await web.verifyTitle('Profile');",
    "for (let repeatIndex = 0; repeatIndex < 2; repeatIndex++) {\n    await web.verifyTitle('Profile');\n  }"));
  assert.deepEqual(analyzeScript(wrapped).rows.map(row => row.kind), ["code", "block", "keyword", "block"]);
  assert.throws(() => wrapKeyword(source, view.revision, 1, { kind: "if", condition: "vars.enabled); process.exit(" }), /boolean identifier/);
  assert.throws(() => wrapKeyword(source, view.revision, 1, { kind: "repeat", times: 0 }), /from 1 to 1000/);
});

test("local variable edits preserve directives, comments and the original scalar type", () => {
  const source = [
    "export default async web => {",
    "  'use strict';",
    "  // keep this with the existing step",
    "  await web.verifyTitle('Profile');",
    "};"
  ].join("\r\n");
  const view = analyzeScript(source);
  const added = insertVariable(source, view.revision, "enabled", false);
  assert.equal(added, source.replace("'use strict';", "'use strict';\r\n  const enabled = false;"));
  const next = analyzeScript(added);
  assert.equal(next.rows[1]?.kind, "variable");
  assert.equal(updateVariable(added, next.revision, 1, true), added.replace("= false;", "= true;"));
  assert.throws(() => updateVariable(added, next.revision, 1, "false"), /literal type/);
  assert.throws(() => insertVariable(source, view.revision, "web", 1), /already used/);
  assert.throws(() => insertVariable(source, view.revision, "const", 1), /variable name/);
});
