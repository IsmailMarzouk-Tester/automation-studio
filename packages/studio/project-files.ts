import { randomUUID } from "node:crypto";
import { constants, copyFile, link, lstat, mkdir, open, readFile, readdir, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { StudioError } from "../core/model.ts";
import { regularDirectory, validPart, testCasesRoot, locateScript, loadScript, scriptRevision } from "../core/test-case.ts";
import type { ScriptSnapshot } from "../core/test-case.ts";
import { authorTypeFile, authorTypes } from "../core/test-source.ts";
export { readTestCase } from "../core/test-case.ts";

async function walk(folder: string, prefix: string, extension: ".ts" | ".json"): Promise<string[]> {
  await regularDirectory(folder);
  const entries = await readdir(folder, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (!validPart(entry.name) || entry.isSymbolicLink()) continue;
    const id = prefix + entry.name;
    if (entry.isDirectory()) files.push(...await walk(join(folder, entry.name), id + "/", extension));
    if (entry.isFile() && entry.name.endsWith(extension) && !entry.name.endsWith(".d.ts")) files.push(id);
  }
  return files;
}

export async function listTestCases(projectRoot: string): Promise<string[]> {
  return (await walk(await testCasesRoot(projectRoot), "", ".ts")).sort();
}

export async function listApiIds(projectRoot: string, folder: "Request Objects" | "Response Schemas") {
  const path = join(projectRoot, folder);
  try { await regularDirectory(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
  return (await walk(path, "", ".json")).map(id => id.slice(0, -5)).sort();
}

export async function publishNewFile(path: string, source: string) {
  const temporary = path + "." + randomUUID() + ".tmp";
  const staged = await open(temporary, "wx");
  try {
    try {
      await staged.writeFile(source, "utf8");
      await staged.sync();
    } finally { await staged.close(); }
    try {
      await link(temporary, path);
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException).code;
      if (!code || !["EPERM", "ENOSYS", "ENOTSUP", "EXDEV"].includes(code)) throw cause;
      await copyFile(temporary, path, constants.COPYFILE_EXCL);
    }
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

export async function ensureCaseTypes(projectRoot: string) {
  let folder = projectRoot;
  for (const part of ["Include", "studio"]) {
    folder = join(folder, part);
    try { await mkdir(folder); }
    catch (cause) { if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause; }
    await regularDirectory(folder);
  }
  const path = join(folder, authorTypeFile);
  const declaration = await authorTypes();
  try { await publishNewFile(path, declaration); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 128 * 1024 ||
        (await readFile(path, "utf8")).replaceAll("\r\n", "\n") !== declaration.replaceAll("\r\n", "\n")) {
      throw new StudioError("invalid", "The project's Studio type declaration conflicts with this version.");
    }
  }
}

export async function createTestCase(projectRoot: string, name: string, source: string, includeTypes = false): Promise<ScriptSnapshot> {
  if (typeof name !== "string" || !validPart(name) || name.length > 100 || name.endsWith(".ts") || !source.isWellFormed()) {
    throw new StudioError("invalid", "Use a valid test name without a path or extension.");
  }
  const root = await testCasesRoot(projectRoot);
  const id = name + ".ts";
  try {
    if (includeTypes) await ensureCaseTypes(projectRoot);
    await publishNewFile(join(root, id), source);
    return { id, source, revision: scriptRevision(source) };
  } catch (cause) {
    if (cause instanceof StudioError) throw cause;
    if ((cause as NodeJS.ErrnoException).code === "EEXIST") {
      throw new StudioError("invalid", "A test case with that name already exists.");
    }
    throw new StudioError("blocked", "Could not create the test case.");
  }
}

export async function saveTestCase(projectRoot: string, id: string, source: string, revision: string): Promise<ScriptSnapshot> {
  return replaceProjectFile(() => locateScript(projectRoot, id), id, source, revision);
}

export async function replaceProjectFile(locate: () => Promise<string>, id: string, source: string, revision: string): Promise<ScriptSnapshot> {
  if (!source.isWellFormed()) throw new StudioError("invalid", "The script contains an invalid Unicode sequence.");
  const path = await locate();
  const lock = path + ".studio-lock";
  const temporary = path + "." + randomUUID() + ".tmp";
  const assertRevision = async () => {
    if ((await loadScript(await locate(), id)).revision !== revision) {
      throw new StudioError("invalid", "This file was changed outside the editor. Reload it before saving.");
    }
  };
  let lockHandle;
  try {
    lockHandle = await open(lock, "wx");
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "EEXIST") {
      throw new StudioError("invalid", "This script has an active Studio save lock.");
    }
    throw new StudioError("blocked", "Could not lock the script for writing.");
  }
  let staged = false;
  try {
    await assertRevision();
    if (scriptRevision(source) === revision) return { id, source, revision };
    const file = await open(temporary, "wx");
    staged = true;
    try {
      await file.writeFile(source, "utf8");
      await file.sync();
    } finally {
      await file.close();
    }
    await assertRevision();
    await rename(temporary, path);
    staged = false;
    return { id, source, revision: scriptRevision(source) };
  } catch (cause) {
    if (cause instanceof StudioError) throw cause;
    throw new StudioError("blocked", "Could not save the project file.");
  } finally {
    if (staged) await unlink(temporary).catch(() => undefined);
    await lockHandle.close().catch(() => undefined);
    await unlink(lock).catch(() => undefined);
  }
}
