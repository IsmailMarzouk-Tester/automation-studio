import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { compileSchema, jsonValue } from "./assertions.ts";
import { prepareRequest, readApiFile } from "./request.ts";
import { makeWS } from "../keywords/ws.ts";
import { createSteps } from "../keywords/steps.ts";
import { readProject } from "../core/project.ts";
import type { Result, TestScript } from "../core/model.ts";
import { runTest } from "../runner/run.ts";
import recordLifecycle from "../../fixtures/profile/Test Cases/API/Record Lifecycle.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const root = fileURLToPath(new URL("../../fixtures/profile/", import.meta.url));
const project = await readProject(root + "project.studio.json", "healthy");
const base = project.profile.baseUrl;
const sample = { schemaVersion: 1, kind: "rest", method: "POST", path: "/items/{{id}}?user={{name}}" };
const vars = { id: 22, name: "one & two", enabled: false };
const signal = new AbortController().signal;

test("request templates encode paths and queries, preserve JSON scalar types and read environment credentials", async () => {
  const secrets = new Set<string>();
  const ref = "STUDIO_TEST_REQUEST_BEARER";
  const previous = process.env[ref];
  process.env[ref] = "fixture-secret-for-request-test";
  try {
    const request = prepareRequest({ ...sample, headers: { "x-tag": "user {{id}}" }, auth: { type: "bearer", env: ref },
      body: { enabled: "{{enabled}}", names: ["{{name}}"], id: "{{id}}" } }, base, vars, secrets, signal);
    assert.equal(request.url, base + "/items/22?user=one%20%26%20two");
    assert.equal(request.redirect, "manual");
    assert.equal(request.headers.get("x-tag"), "user 22");
    assert.equal(request.headers.get("authorization"), "Bearer " + process.env[ref]);
    assert.ok(secrets.has(process.env[ref]!));
    assert.deepEqual(await request.json(), { enabled: false, names: ["one & two"], id: 22 });
  } finally { if (previous === undefined) delete process.env[ref]; else process.env[ref] = previous; }
});

test("request and schema files stay inside the project and invalid requests fail before sending", async () => {
  for (const spec of [{ path: "/../outside" }, { path: "https://other.test" }, { path: "//other.test" }, { path: "/{{missing}}" },
    { headers: { authorization: "inline" } }, { auth: { type: "bearer", env: "bad" } }, { headers: { "x-bad": "a\nb" } },
    { method: "GET", body: "{}" }, { method: "WRONG" }, { kind: "graphql" }, { typo: 1 }]) {
    assert.throws(() => prepareRequest({ ...sample, ...spec }, base, vars, new Set(), signal));
  }
  await assert.rejects(readApiFile(root, "Request Objects", "../project.studio"), /relative ID/);
  await assert.rejects(readApiFile(root, "Response Schemas", "missing"), /Could not read/);
});

test("JSON paths distinguish missing, null, arrays and object keys, and schemas reject unsupported keywords", () => {
  assert.equal(jsonValue({ items: [{ name: null }] }, "$.items[0].name"), null);
  assert.throws(() => jsonValue({ items: [] }, "$.items[0]"), /missing JSON path/);
  assert.throws(() => jsonValue({ items: [] }, "$.items.length"), /missing JSON path/);
  assert.throws(() => jsonValue({}, "$.constructor"), /missing JSON path/);
  assert.throws(() => jsonValue({}, "$..items"), /Use a JSON path/);
  const check = compileSchema({ type: "array", items: { type: "object", required: ["count"], properties: { count: { type: ["integer", "null"] } }, additionalProperties: false } });
  check([{ count: null }, { count: 0 }], "$");
  for (const value of [[{}], [{ count: 1.5 }], [{ count: 1, other: 1 }], {}]) assert.throws(() => check(value, "$"), /schema mismatch/);
  assert.throws(() => compileSchema({ properties: { optional: { pattern: "unsupported" } } }), /Unsupported.*pattern/);
  assert.throws(() => compileSchema({ required: null }), /Invalid required/);
});

test("API-only attempts run with no browser and cleanup still verifies deletion after a failed comparison", async () => {
  for (const name of ["healthy", "broken"]) {
    const project = await readProject(root + "project.studio.json", name);
    const run = await runTest({ project, profileName: name, scriptFile: "API/Record Lifecycle.ts", browserName: "webkit", demo: true, script: recordLifecycle });
    assert.equal(run.browser, "none");
    assert.equal(run.outcome, name === "healthy" ? "passed" : "failed", JSON.stringify(run));
    assert.deepEqual(run.steps.slice(-4).map(s => s.status), Array(4).fill("passed"));
    assert.equal(run.steps.at(-1)?.actual, "404");
    if (name === "broken") assert.deepEqual(run.steps.filter(s => s.status === "failed").map(s => [s.action, s.expected, s.actual]), [["verifyJsonValue", "Studio QA", "Original"]]);
  }
});

test("each attempt must verify and a failed send clears the previous response", async () => {
  const execute = (script: TestScript) => runTest({ project, profileName: "healthy", scriptFile: "test.ts", browserName: "webkit", demo: true, script });
  assert.equal((await execute(test => test.ws.sendRequest("records/create"))).outcome, "invalid");
  const run = await execute(async test => {
    await test.ws.sendRequest("records/create");
    await test.ws.sendRequest("missing").catch(() => {});
    await test.ws.verifyStatusCode(201);
  });
  assert.equal(run.outcome, "invalid");
  assert.match(run.steps.at(-1)?.reason ?? "", /Await a successful request/);
});

test("WS refuses overlapping sends, handles a transport timeout and recovers with the next request", async () => {
  const result = { steps: [] } as unknown as Result;
  const configured = { ...project, profile: { ...project.profile, timeoutMs: 100 } };
  let started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  let count = 0;
  const ws = makeWS(configured, createSteps(result, signal, () => []), signal, new Set(), () => vars, async () => {
    if (++count > 1) return Response.json({ value: 1 });
    started();
    return new Promise(resolve => setTimeout(() => resolve(Response.json("old")), 220));
  });
  const first = ws.sendRequest("records/create", { demoUser: "fixture" });
  await ready;
  await assert.rejects(ws.sendRequest("records/create"), /Await the previous/);
  await assert.rejects(first, /step timeout/);
  await ws.sendRequest("records/create", { demoUser: "fixture" });
  await ws.verifyJsonValue("$.value", 1);
  await assert.rejects(ws.verifyJsonValue("$.value", "1"), /response differed/);
  assert.match(result.steps.at(-1)?.reason ?? "", /Expected string, received number/);
});

test("response limits, credential-header redaction, and explicit cancellation are enforced", async () => {
  const result = { steps: [] } as unknown as Result;
  const stop = new AbortController();
  let count = 0;
  const ws = makeWS(project, createSteps(result, stop.signal, () => []), stop.signal, new Set(), () => project.profile.variables, async () => {
    if (++count === 1) return new Response(new Uint8Array(4 * 1024 * 1024 + 1));
    return new Response("ok", { headers: { "set-cookie": "private-cookie-contents" } });
  });
  await assert.rejects(ws.sendRequest("records/create"), /4 MiB/);
  await ws.sendRequest("records/create");
  await assert.rejects(ws.verifyHeader("set-cookie", "different-private-cookie"), /response differed/);
  assert.doesNotMatch(JSON.stringify(result.steps), /private-cookie/);
  stop.abort();
  await assert.rejects(ws.sendRequest("records/create"));
  assert.equal(count, 2);
});
