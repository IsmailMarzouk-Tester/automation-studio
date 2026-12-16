import { isDeepStrictEqual } from "node:util";
import { StudioError } from "../core/model.ts";
import { invalid, object } from "./request.ts";

export function jsonValue(body: unknown, path: string): unknown {
  if (typeof path !== "string" || !/^\$(?:\.[A-Za-z_][A-Za-z_0-9]*|\[(?:0|[1-9][0-9]*)\])*$/.test(path)) invalid("Use a JSON path such as $.items[0].name.");
  let value = body;
  for (const match of path.matchAll(/\.([A-Za-z_][A-Za-z_0-9]*)|\[([0-9]+)\]/g)) {
    const key = match[1] ?? match[2];
    const found = match[1] === undefined ? Array.isArray(value) : object(value);
    if (!found || !Object.hasOwn(value as object, key)) throw new StudioError("failed", "Response is missing JSON path " + path + ".");
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

const types = ["object", "array", "string", "boolean", "number", "integer", "null"];
const supported = new Set(["type", "properties", "required", "items", "additionalProperties", "enum", "const", "title", "description"]);
type Check = (value: unknown, path: string) => void;

// Compile every branch before checking the payload, including absent optional properties.
export function compileSchema(schema: unknown): Check {
  if (typeof schema === "boolean") return (_, path) => { if (!schema) mismatch(path, "false schema"); };
  if (!object(schema)) invalid("A response schema must be an object or boolean.");
  for (const k of Object.keys(schema)) if (!supported.has(k)) invalid("Unsupported response schema keyword: " + k);
  const declared = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  if ((schema.type !== undefined && !declared.length) || declared.some(t => typeof t !== "string" || !types.includes(t)) ||
      new Set(declared).size !== declared.length) invalid("Invalid response schema type.");
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || !schema.enum.length)) invalid("Invalid response schema enum.");
  const required = schema.required ?? [];
  if (!Array.isArray(required) || required.some(k => typeof k !== "string") || new Set(required).size !== required.length ||
      schema.required === null) invalid("Invalid required properties in response schema.");
  if (schema.properties !== undefined && !object(schema.properties)) invalid("Invalid response schema properties.");
  const properties = new Map(Object.entries(schema.properties ?? {}).map(([key, spec]) => [key, compileSchema(spec)]));
  const items = schema.items === undefined ? undefined : compileSchema(schema.items);
  const extra = schema.additionalProperties === undefined ? undefined : compileSchema(schema.additionalProperties);
  const allowed = schema.enum as unknown[] | undefined;
  return (value, path) => {
    const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
    if (declared.length && !declared.includes(type) && !(declared.includes("integer") && Number.isInteger(value))) mismatch(path, "type " + declared.join(" or "));
    if (allowed && !allowed.some(option => isDeepStrictEqual(option, value))) mismatch(path, "enum");
    if (Object.hasOwn(schema, "const") && !isDeepStrictEqual(schema.const, value)) mismatch(path, "const");
    if (Array.isArray(value) && items) value.forEach((item, i) => items(item, path + "[" + i + "]"));
    if (!object(value)) return;
    for (const name of required) if (!Object.hasOwn(value, name)) mismatch(path, "required property " + name);
    for (const [key, child] of Object.entries(value)) (properties.get(key) ?? extra)?.(child, path + "[" + JSON.stringify(key) + "]");
  };
}

function mismatch(path: string, expected: string): never {
  throw new StudioError("failed", "Response schema mismatch at " + path + " (" + expected + ").");
}
