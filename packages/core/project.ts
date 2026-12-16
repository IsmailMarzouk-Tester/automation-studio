import { readFile, readdir, lstat } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { StudioError } from "./model.ts";
import type { LocatorSpec, Project, TestObject } from "./model.ts";
import { scriptRevision, validPart } from "./test-case.ts";
import { parseWindowsTarget } from "./windows.ts";
import type { WindowsObject } from "./windows.ts";
import { parseAndroidTarget } from "./android.ts";
import { pluginIds, readPluginKeywords } from "./plugins.ts";
import type { AndroidObject } from "./android.ts";

function record(input: unknown, field: string): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new StudioError("invalid", field + " must be a JSON object.");
  }
  return input as Record<string, unknown>;
}

function nonempty(input: unknown, field: string): string {
  if (typeof input !== "string" || !input.trim()) throw new StudioError("invalid", field + " is required.");
  return input;
}

const roles = new Set(["button", "link", "heading", "textbox", "checkbox", "combobox"]);

function readLocator(input: unknown, field: string): LocatorSpec {
  const object = record(input, field);
  const value = nonempty(object.value, field + ".value");
  const kind = object.kind;
  if (kind === "label" || kind === "testId" || kind === "css" || kind === "xpath") return { kind, value };
  if (kind === "role" && typeof object.role === "string" && roles.has(object.role)) {
    return { kind, role: object.role as Extract<LocatorSpec, { kind: "role" }>["role"], value };
  }
  throw new StudioError("invalid", "Unsupported locator for " + field + ".");
}

export function parseProject(input: unknown, profileName: string): Project {
  const doc = record(input, "Project");
  if (doc.schemaVersion !== 1) throw new StudioError("invalid", "Unsupported project schema version. Expected 1.");
  const objects: Record<string, TestObject> = Object.create(null);
  const windowsObjects: Record<string, WindowsObject> = Object.create(null);
  const mobileObjects: Record<string, AndroidObject> = Object.create(null);
  for (const [id, value] of Object.entries(record(doc.objects, "Objects"))) {
    nonempty(id, "Object ID");
    const object = record(value, id);
    if (object.platform === "windows") {
      if ((object.kind !== "automationId" && object.kind !== "name") || object.alternatives !== undefined)
        throw new StudioError("invalid", "Choose AutomationId or Name for Windows object " + id + ".");
      windowsObjects[id] = { kind: object.kind, value: nonempty(object.value, id + ".value") };
      continue;
    }
    if (object.platform === "android") {
      if (!["accessibilityId", "resourceId"].includes(String(object.kind)) || object.alternatives !== undefined) {
        throw new StudioError("invalid", "Unsupported Android locator for " + id + ".");
      }
      mobileObjects[id] = { kind: object.kind as AndroidObject["kind"], value: nonempty(object.value, id + ".value") };
      continue;
    }
    const primary = readLocator(object, id);
    if (object.alternatives === undefined) {
      objects[id] = primary;
      continue;
    }
    if (!Array.isArray(object.alternatives)) throw new StudioError("invalid", id + ".alternatives must be an array.");
    objects[id] = { ...primary, alternatives: object.alternatives.map((candidate, index) => readLocator(candidate, id + ".alternatives[" + index + "]")) };
  }
  const profiles = record(doc.profiles, "Profiles");
  if (!Object.hasOwn(profiles, profileName)) throw new StudioError("invalid", "Unknown profile: " + profileName);
  const profile = record(profiles[profileName], "Profile " + profileName);
  let address: URL;
  try {
    address = new URL(nonempty(profile.baseUrl, "Base URL"));
  } catch {
    throw new StudioError("invalid", "Profile must supply a valid base URL.");
  }
  if (!["https:", "http:"].includes(address.protocol) || address.username || address.password || address.search || address.hash) {
    throw new StudioError("invalid", "Use an HTTP(S) base URL without credentials, query, or fragment.");
  }
  const timeoutMs = profile.timeoutMs ?? 2500;
  if (typeof timeoutMs !== "number" || !Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) {
    throw new StudioError("invalid", "timeoutMs must be an integer between 100 and 60000.");
  }
  const runTimeoutMs = profile.runTimeoutMs ?? 120_000;
  if (typeof runTimeoutMs !== "number" || !Number.isSafeInteger(runTimeoutMs) || runTimeoutMs < timeoutMs || runTimeoutMs > 3_600_000) {
    throw new StudioError("invalid", "runTimeoutMs must be an integer from timeoutMs to 3600000.");
  }
  const navigationTimeoutMs = profile.navigationTimeoutMs;
  if (navigationTimeoutMs !== undefined && (typeof navigationTimeoutMs !== "number" || !Number.isSafeInteger(navigationTimeoutMs) ||
      navigationTimeoutMs < 100 || navigationTimeoutMs > runTimeoutMs)) {
    throw new StudioError("invalid", "navigationTimeoutMs must be an integer from 100 to runTimeoutMs.");
  }
  const variables: Record<string, string | number | boolean> = Object.create(null);
  for (const [name, value] of Object.entries(record(profile.variables ?? {}, "Profile variables"))) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ||
        (typeof value !== "string" && typeof value !== "boolean" && !(typeof value === "number" && Number.isFinite(value)))) {
      throw new StudioError("invalid", "Invalid profile variable: " + name);
    }
    variables[name] = value as string | number | boolean;
  }
  const plugins = pluginIds(doc.plugins);
  const listeners: unknown = doc.listeners;
  if (listeners !== undefined && (!Array.isArray(listeners) || listeners.some(name => typeof name !== "string" ||
      !validPart(name) || !name.endsWith(".ts") || name.endsWith(".d.ts")) ||
      new Set(listeners.map(name => name.toLowerCase())).size !== listeners.length)) {
    throw new StudioError("invalid", "Project listeners must be unique TypeScript filenames inside Test Listeners.");
  }
  return {
    name: nonempty(doc.name, "Project name"),
    ...(plugins.length ? { plugins: Object.freeze(plugins) } : {}),
    ...(listeners === undefined ? {} : { listeners: Object.freeze([...listeners]) }),
    objects, ...(Object.keys(windowsObjects).length ? { windowsObjects } : {}), ...(Object.keys(mobileObjects).length ? { mobileObjects } : {}),
    profile: { baseUrl: address.href.replace(/\/$/, ""), timeoutMs, runTimeoutMs, variables: Object.freeze(variables),
      ...(navigationTimeoutMs === undefined ? {} : { navigationTimeoutMs }),
      ...(profile.windows === undefined ? {} : { windows: parseWindowsTarget(profile.windows) }),
      ...(profile.android === undefined ? {} : { android: parseAndroidTarget(profile.android) }) }
  };
}

async function readJson(filename: string): Promise<{ value: unknown; source: string }> {
  try {
    const info = await lstat(filename);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error("Not a regular file");
    const source = await readFile(filename, "utf8");
    return { value: JSON.parse(source), source };
  } catch {
    throw new StudioError("invalid", "Could not read project JSON: " + filename);
  }
}

async function readObjects(folder: string, revisions: Record<string, string>, root = folder): Promise<[string, unknown][]> {
  const info = await lstat(folder);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new StudioError("invalid", "Invalid Object Repository.");
  const entries = await readdir(folder, { withFileTypes: true });
  const objects: [string, unknown][] = [];
  for (const entry of entries) {
    const filename = join(folder, entry.name);
    if (entry.isDirectory()) objects.push(...await readObjects(filename, revisions, root));
    if (entry.isFile() && entry.name.endsWith(".json")) {
      const id = relative(root, filename).split(sep).join("/").slice(0, -5);
      const { value, source } = await readJson(filename);
      objects.push([id, value]);
      revisions[id] = scriptRevision(source);
    }
  }
  return objects;
}

export async function readProject(filename: string, profileName: string): Promise<Project> {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(profileName)) {
    throw new StudioError("invalid", "Use a profile name containing letters, digits, dashes or underscores.");
  }
  const manifest = record((await readJson(filename)).value, "Project");
  if (manifest.schemaVersion !== 1) throw new StudioError("invalid", "Unsupported project schema version. Expected 1.");
  const root = resolve(dirname(filename));
  const profile = (await readJson(join(root, "Profiles", profileName + ".json"))).value;
  const objectRevisions: Record<string, string> = Object.create(null);
  let objects;
  try {
    objects = Object.fromEntries(await readObjects(join(root, "Object Repository"), objectRevisions));
  } catch (error) {
    if (error instanceof StudioError) throw error;
    throw new StudioError("invalid", "Could not open the project Object Repository.");
  }
  const project = parseProject({ ...manifest, objects, profiles: { [profileName]: profile } }, profileName);
  return { ...project, root, objectRevisions, ...(project.plugins ? { pluginKeywords: await readPluginKeywords(root, project.plugins) } : {}) };
}
