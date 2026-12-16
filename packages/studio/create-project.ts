import { mkdir, rmdir, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { StudioError } from "../core/model.ts";
import { parseProject } from "../core/project.ts";
import { regularDirectory, validPart } from "../core/test-case.ts";
import { publishNewFile } from "./project-files.ts";

export async function createProject(parent: string, name: string, baseUrl: string): Promise<string> {
  if (typeof name !== "string" || name !== name.trim() || !validPart(name) || name.length > 100) {
    throw new StudioError("invalid", "Choose a valid folder name for the new project.");
  }
  const manifest = { schemaVersion: 1, name };
  const { profile } = parseProject({ ...manifest, profiles: { default: { baseUrl } }, objects: {} }, "default");
  const folder = resolve(parent);
  await regularDirectory(folder);
  const root = join(folder, name);
  try { await mkdir(root); }
  catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "EEXIST") throw new StudioError("invalid", "A file or folder with that project name already exists.");
    throw new StudioError("blocked", "Could not create the project in the selected parent folder.");
  }
  const directories = [root];
  const files: string[] = [];
  async function add(file: string, contents: string) {
    const path = join(root, file);
    await publishNewFile(path, contents);
    files.push(path);
  }
  try {
    for (const path of ["Profiles", "Test Cases", "Object Repository", "Test Suites", "Test Suite Collections", "Data Files",
      "Keywords", "Plugins", "Test Listeners", "Include", "Include/features", "Request Objects", "Response Schemas", "Reports"]) {
      const target = join(root, path);
      await mkdir(target);
      directories.push(target);
    }
    await add("Profiles/default.json", JSON.stringify({ baseUrl: profile.baseUrl, variables: {} }, null, 2) + "\n");
    await add("Test Cases/.gitkeep", "");
    await add("Object Repository/.gitkeep", "");
    await add(".gitignore", "/Reports/\n/runs/\n");
    await add("package.json", JSON.stringify({ private: true, type: "module" }, null, 2) + "\n");
    await add("tsconfig.json", JSON.stringify({
      compilerOptions: { target: "ES2024", module: "NodeNext", strict: true, noEmit: true },
      include: ["Test Cases/**/*.ts", "Keywords/**/*.ts", "Plugins/**/*.ts", "Test Listeners/**/*.ts", "Include/**/*.d.ts"]
    }, null, 2) + "\n");
    await add("project.studio.json", JSON.stringify(manifest, null, 2) + "\n");
    return root;
  } catch {
    for (const file of files.reverse()) await unlink(file).catch(() => undefined);
    for (const dir of directories.reverse()) await rmdir(dir).catch(() => undefined);
    throw new StudioError("blocked", "Could not finish creating the project.");
  }
}
