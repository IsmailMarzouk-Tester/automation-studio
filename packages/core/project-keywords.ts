import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { StudioError } from "./model.ts";
import { regularDirectory, validPart } from "./test-case.ts";
import { locatePluginKeyword } from "./plugins.ts";
import type { PluginKeywords } from "./plugins.ts";

function isKeywordId(id: string) {
  return validPart(id) && !id.toLowerCase().endsWith(".d");
}

export async function listProjectKeywords(root: string): Promise<string[]> {
  const folder = join(root, "Keywords");
  try {
    await regularDirectory(folder);
    const entries = await readdir(folder, { withFileTypes: true });
    return entries.filter(entry => entry.isFile() && entry.name.endsWith(".ts"))
      .map(entry => entry.name.slice(0, -3)).filter(isKeywordId).sort();
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new StudioError("invalid", "Could not open the project's Keywords directory.");
  }
}

export async function locateProjectKeyword(root: string, id: string, pluginKeywords?: PluginKeywords): Promise<string> {
  if (id.includes("/")) return locatePluginKeyword(root, id, pluginKeywords);
  if (!isKeywordId(id)) throw new StudioError("invalid", "Choose a custom keyword by name without a path or extension.");
  const folder = join(root, "Keywords");
  const path = join(folder, id + ".ts");
  try {
    await regularDirectory(folder);
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink()) throw new Error();
  } catch {
    throw new StudioError("invalid", "Could not locate the custom keyword " + id + ".");
  }
  return path;
}
