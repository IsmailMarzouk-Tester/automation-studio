import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { StudioError } from "./model.ts";

export type ScriptSnapshot = { id: string; source: string; revision: string };

export function scriptRevision(source: string): string {
  return createHash("sha256").update(source).digest("hex");
}

export async function regularDirectory(path: string) {
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new StudioError("invalid", "Use a regular test project directory.");
}

export function validPart(part: string): boolean {
  return !!part && part !== "." && part !== ".." && !/[<>:"/\\|?*\x00-\x1f]/.test(part) && !/[. ]$/.test(part) &&
    !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part);
}

export async function testCasesRoot(projectRoot: string): Promise<string> {
  const root = resolve(projectRoot);
  const testCases = join(root, "Test Cases");
  try {
    await regularDirectory(root);
    await regularDirectory(testCases);
  } catch (cause) {
    if (cause instanceof StudioError) throw cause;
    throw new StudioError("invalid", "Could not open the project's Test Cases folder.");
  }
  return testCases;
}

export async function locateScript(projectRoot: string, id: string): Promise<string> {
  const parts = id.split("/");
  if (!parts.every(validPart) || !id.endsWith(".ts") || id.endsWith(".d.ts")) {
    throw new StudioError("invalid", "Choose a TypeScript test inside the Test Cases folder.");
  }
  let path = await testCasesRoot(projectRoot);
  try {
    for (const part of parts.slice(0, -1)) {
      path = join(path, part);
      await regularDirectory(path);
    }
    path = join(path, parts.at(-1)!);
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink()) throw new StudioError("invalid", "Choose a regular TypeScript test file.");
  } catch (cause) {
    if (cause instanceof StudioError) throw cause;
    throw new StudioError("invalid", "Could not locate the requested test case.");
  }
  return path;
}

export async function loadScript(path: string, id: string): Promise<ScriptSnapshot> {
  try {
    const source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await readFile(path));
    return { id, source, revision: scriptRevision(source) };
  } catch {
    throw new StudioError("invalid", "Could not read the test case as UTF-8.");
  }
}

export async function readTestCase(projectRoot: string, id: string): Promise<ScriptSnapshot> {
  return loadScript(await locateScript(projectRoot, id), id);
}
