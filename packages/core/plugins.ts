import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { StudioError } from "./model.ts";
import { regularDirectory, validPart } from "./test-case.ts";

export type PluginKeywords = Readonly<Record<string, string>>;
const identifier = (name: unknown): name is string => typeof name === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(name) && validPart(name);
const scriptName = (name: unknown): name is string =>
  typeof name === "string" && validPart(name) && name.endsWith(".ts") && !name.endsWith(".d.ts");

export function pluginIds(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(identifier) || new Set(value).size !== value.length) {
    throw new StudioError("invalid", "Project plugins must be unique lowercase IDs using letters, digits or dashes.");
  }
  return [...value];
}

async function pluginFile(root: string, id: string, name: string) {
  const directory = join(root, "Plugins");
  const plugin = join(directory, id);
  try {
    await regularDirectory(directory);
    await regularDirectory(plugin);
    const path = join(plugin, name);
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error();
    return path;
  } catch { throw new StudioError("invalid", "Could not open " + id + "/" + name + " as a regular plugin file."); }
}

export async function readPluginKeywords(root: string, ids: readonly string[]): Promise<PluginKeywords> {
  const keywords: Record<string, string> = Object.create(null);
  for (const id of pluginIds(ids)) {
    const path = await pluginFile(root, id, "plugin.json");
    let manifest;
    try { manifest = JSON.parse(await readFile(path, "utf8")); }
    catch { throw new StudioError("invalid", "Could not read plugin.json for " + id + "."); }
    if (manifest?.apiVersion !== 1 || manifest.id !== id || !manifest.keywords || typeof manifest.keywords !== "object" ||
        Array.isArray(manifest.keywords) || !Object.keys(manifest.keywords).length) {
      throw new StudioError("invalid", "Plugin " + id + " requires API version 1, its matching ID and exported keywords.");
    }
    for (const [name, script] of Object.entries(manifest.keywords)) {
      if (!identifier(name) || !scriptName(script)) throw new StudioError("invalid", "Invalid keyword or TypeScript filename in plugin " + id + ".");
      await pluginFile(root, id, script);
      keywords[id + "/" + name] = script;
    }
  }
  return Object.freeze(keywords);
}

export async function locatePluginKeyword(root: string, key: string, exports?: PluginKeywords) {
  const parts = key.split("/");
  if (parts.length !== 2 || !parts.every(identifier)) throw new StudioError("invalid", "Choose a keyword by name without a path, or an enabled plugin/keyword ID.");
  if (!exports || !Object.hasOwn(exports, key)) throw new StudioError("invalid", "The project does not enable the plugin keyword " + key + ".");
  const script = exports[key];
  if (!scriptName(script)) throw new StudioError("invalid", "Invalid exported keyword filename.");
  return pluginFile(root, parts[0], script);
}
