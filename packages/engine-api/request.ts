import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { StudioError } from "../core/model.ts";
import type { Profile } from "../core/model.ts";
import { regularDirectory, validPart } from "../core/test-case.ts";

export function invalid(message: string): never { throw new StudioError("invalid", message); }

export function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export async function readApiFile(root: string | undefined, folder: "Request Objects" | "Response Schemas", id: string): Promise<unknown> {
  if (!root || typeof id !== "string" || !id.split("/").every(validPart)) invalid("Choose a project file by its relative ID.");
  const parts = id.split("/");
  let dir = join(root, folder);
  try {
    await regularDirectory(root);
    await regularDirectory(dir);
    for (const part of parts.slice(0, -1)) {
      dir = join(dir, part);
      await regularDirectory(dir);
    }
    const path = join(dir, parts.at(-1)! + ".json");
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw new Error();
    return JSON.parse(await readFile(path, "utf8"));
  } catch { return invalid("Could not read " + folder + "/" + id + ".json as a regular project JSON file."); }
}

const placeholder = /\{\{([A-Za-z_][A-Za-z_0-9]*)\}\}/g;
export function prepareRequest(input: unknown, baseUrl: string, vars: Profile["variables"], secrets: Set<string>, signal: AbortSignal): Request {
  if (!object(input) || input.schemaVersion !== 1 || !["rest", "graphql"].includes(String(input.kind))) invalid("Use a version 1 REST or GraphQL request object.");
  const graphql = input.kind === "graphql";
  const allowed = ["schemaVersion", "kind", "path", "headers", "auth", ...(graphql ? ["query", "variables", "operationName"] : ["method", "body"])];
  if (Object.keys(input).some(key => !allowed.includes(key))) invalid("Unsupported request object field.");
  const variable = (name: string) => {
    if (!Object.hasOwn(vars, name)) invalid("Missing request variable: " + name);
    return vars[name];
  };
  function template(value: string, encode = false) {
    return value.replace(placeholder, (_, name: string) => encode ? encodeURIComponent(String(variable(name))) : String(variable(name)));
  }
  function json(value: unknown): unknown {
    if (typeof value === "string") {
      const whole = /^\{\{([A-Za-z_][A-Za-z_0-9]*)\}\}$/.exec(value);
      return whole ? variable(whole[1]) : template(value);
    }
    if (Array.isArray(value)) return value.map(json);
    if (object(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, json(v)]));
    return value;
  }
  if (typeof input.path !== "string" || !/^\/(?!\/)/.test(input.path) || /[\\#\u0000-\u0020]/.test(input.path)) invalid("Use a path relative to the selected profile.");
  const address = new URL("." + template(input.path, true), baseUrl + "/");
  if (!address.href.startsWith(baseUrl + "/")) invalid("Request path leaves the selected profile.");
  const method = graphql ? "POST" : input.method;
  if (typeof method !== "string" || !["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(method)) invalid("Unsupported REST method.");
  const headers = new Headers();
  function secret(ref: unknown) {
    if (typeof ref !== "string" || !/^[A-Z_][A-Z0-9_]*$/.test(ref)) invalid("Use an environment variable name for request credentials.");
    const value = process.env[ref];
    if (!value) throw new StudioError("blocked", "Missing request credential: " + ref);
    secrets.add(value);
    return value;
  }
  if (input.headers !== undefined) {
    if (!object(input.headers)) invalid("Request headers must be an object.");
    for (const [name, value] of Object.entries(input.headers)) {
      const env = object(value) && Object.keys(value).length === 1 && Object.hasOwn(value, "env");
      if (!env && (typeof value !== "string" || /^(authorization|proxy-authorization|cookie|x-api-key)$/i.test(name))) invalid("Credential headers require an environment reference.");
      try {
        if (headers.has(name)) invalid("Duplicate request header.");
        headers.set(name, env ? secret((value as Record<string, unknown>).env) : template(value as string));
      } catch (error) {
        if (error instanceof StudioError) throw error;
        invalid("Invalid request header name or value.");
      }
    }
  }
  if (input.auth !== undefined) {
    if (!object(input.auth) || input.auth.type !== "bearer" || Object.keys(input.auth).some(k => !["type", "env"].includes(k)) || headers.has("authorization")) invalid("Use a single bearer credential or an authorization header reference.");
    try { headers.set("authorization", "Bearer " + secret(input.auth.env)); }
    catch (error) { if (error instanceof StudioError) throw error; invalid("Invalid bearer credential."); }
  }
  let body: string | undefined;
  if (graphql) {
    if (typeof input.query !== "string" || !input.query.trim() || (input.variables !== undefined && !object(input.variables)) ||
        (input.operationName !== undefined && (typeof input.operationName !== "string" || !/^[_A-Za-z][_0-9A-Za-z]*$/.test(input.operationName)))) invalid("Invalid GraphQL operation or variables.");
    body = JSON.stringify({ query: input.query, operationName: input.operationName, variables: json(input.variables ?? {}) });
  } else if (Object.hasOwn(input, "body")) {
    if (method === "GET" || method === "HEAD") invalid("GET and HEAD cannot include a request body.");
    body = JSON.stringify(json(input.body));
  }
  if (body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");
  return new Request(address, { method, headers, body, signal, redirect: "manual" });
}
