import { StudioError } from "../core/model.ts";
import type { Profile, Project, Scalar, Step, WS } from "../core/model.ts";
import { compileSchema, jsonValue } from "../engine-api/assertions.ts";
import { invalid, prepareRequest, readApiFile } from "../engine-api/request.ts";
import { bindVariables } from "../runner/call-test-case.ts";
import { untilAbort } from "../runner/listeners.ts";
import type { RecordStep } from "./steps.ts";

type Reply = { status: number; headers: Headers; text: string };
const maxBytes = 4 * 1024 * 1024;

async function readReply(response: Response): Promise<Reply> {
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > maxBytes) {
          await reader.cancel();
          throw new StudioError("blocked", "Response exceeds the 4 MiB verification limit.");
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
  }
  return { status: response.status, headers: response.headers, text: Buffer.concat(chunks, length).toString("utf8") };
}

export function makeWS(project: Project, step: RecordStep, signal: AbortSignal, secrets: Set<string>,
  variables: () => Profile["variables"], transport: (request: Request) => Promise<Response>): WS {
  let reply: Reply | undefined;
  let pending = false;
  const extracted: Record<string, Scalar> = Object.create(null);
  function last() {
    if (!reply || pending) return invalid("Await a successful request before inspecting its response.");
    return reply;
  }
  function body(): unknown {
    const { text } = last();
    try { return JSON.parse(text); }
    catch { throw new StudioError("failed", "Response body is not valid JSON."); }
  }
  function compare(row: Step, expected: unknown, actual: unknown, sensitive = false) {
    const format = (value: unknown) => typeof value === "string" ? value : JSON.stringify(value);
    row.expected = sensitive ? "[REDACTED]" : format(expected);
    row.actual = sensitive ? "[REDACTED]" : actual === null ? null : format(actual);
    if (actual !== expected) {
      const type = (value: unknown) => value === null ? "null" : typeof value;
      const detail = type(actual) === type(expected) ? "" : " Expected " + type(expected) + ", received " + type(actual) + ".";
      throw new StudioError("failed", "The response differed from the expected value." + detail);
    }
  }
  return {
    sendRequest: (id, inputs) => step("sendRequest", async () => {
      if (pending) invalid("Await the previous request before sending another.");
      reply = undefined;
      pending = true;
      try {
        const spec = await readApiFile(project.root, "Request Objects", id);
        const vars = bindVariables({ ...variables(), ...extracted }, inputs, "Request");
        const deadline = AbortSignal.timeout(project.profile.timeoutMs);
        const active = AbortSignal.any([signal, deadline]);
        const request = prepareRequest(spec, project.profile.baseUrl, vars, secrets, active);
        active.throwIfAborted();
        try { reply = await untilAbort(active, async () => readReply(await transport(request))); }
        catch (error) {
          signal.throwIfAborted();
          if (deadline.aborted) throw new StudioError("failed", "Request exceeded the configured step timeout.");
          if (error instanceof StudioError) throw error;
          throw new StudioError("blocked", "The request could not reach the service or read its response.");
        }
      } finally { pending = false; }
    }, id),
    verifyStatusCode: expected => step("verifyStatusCode", async row => {
      if (!Number.isInteger(expected) || expected < 100 || expected > 599) invalid("Use an HTTP status code from 100 to 599.");
      compare(row, expected, last().status);
    }),
    verifyHeader: (name, expected) => step("verifyHeader", async row => {
      const headers = last().headers;
      let actual: string | null;
      try { actual = headers.get(name); }
      catch { return invalid("Invalid response header name."); }
      const sensitive = /^(set-cookie|cookie|authorization|proxy-authorization|x-api-key)$/i.test(name);
      compare(row, expected, actual, sensitive);
    }, name),
    verifyJsonValue: (path, expected) => step("verifyJsonValue", async row => {
      const actual = jsonValue(body(), path);
      if (typeof actual === "object" && actual !== null) throw new StudioError("failed", "The selected JSON value is not a scalar.");
      compare(row, expected, actual);
    }, path),
    verifySchema: id => step("verifySchema", async () => {
      const check = compileSchema(await readApiFile(project.root, "Response Schemas", id));
      check(body(), "$");
    }, id),
    extractValue: (path, name) => step("extractValue", async () => {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) invalid("Use an identifier as the extracted variable name.");
      const value = jsonValue(body(), path);
      if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") throw new StudioError("failed", "Extract a text, number or boolean response value.");
      extracted[name] = value;
      return value;
    }, path)
  };
}
