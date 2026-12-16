import { lstat, mkdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { StudioError } from "../core/model.ts";
import { parseProject, readProject } from "../core/project.ts";
import { loadScript, readTestCase, regularDirectory, scriptRevision, validPart } from "../core/test-case.ts";
import { listProjectKeywords, locateProjectKeyword } from "../core/project-keywords.ts";
import type { PluginKeywords } from "../core/plugins.ts";
import { listTestCases, publishNewFile, replaceProjectFile } from "./project-files.ts";
import { compileLocator } from "../keywords/locators.ts";
import { launchBrowser } from "../engine-web/browser.ts";
import type { BrowserName } from "../engine-web/browser.ts";
import { profileUrl } from "../engine-web/profile-url.ts";
import { fixtureResponse } from "../../fixtures/profile/fixture.ts";

export type SettingKind = "profile" | "object";
export type SettingFile = { id: string; revision: string; value: Record<string, unknown> };

async function settingPath(root: string, kind: SettingKind, id: string, create = false) {
  const parts = typeof id === "string" ? id.split("/") : [];
  if (!["profile", "object"].includes(kind) || !parts.length || !parts.every(validPart) ||
      (kind === "profile" && !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id))) {
    throw new StudioError("invalid", "Use a valid project object ID or profile name.");
  }
  await regularDirectory(root);
  let folder = join(root, kind === "profile" ? "Profiles" : "Object Repository");
  await regularDirectory(folder);
  for (const part of parts.slice(0, -1)) {
    folder = join(folder, part);
    if (create) {
      try { await mkdir(folder); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    }
    await regularDirectory(folder);
  }
  const path = join(folder, parts.at(-1)! + ".json");
  if (!create) {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink()) throw new StudioError("invalid", "Choose a regular JSON file in the project.");
  }
  return path;
}

function validate(kind: SettingKind, value: unknown) {
  return parseProject({
    schemaVersion: 1, name: "Studio settings",
    profiles: { selected: kind === "profile" ? value : { baseUrl: "https://fixture.test" } },
    objects: kind === "object" ? { selected: value } : {}
  }, "selected");
}

export async function openSetting(root: string, kind: SettingKind, id: string): Promise<SettingFile> {
  const snapshot = await loadScript(await settingPath(root, kind, id), id);
  let value;
  try { value = JSON.parse(snapshot.source); }
  catch { throw new StudioError("invalid", "This project file contains invalid JSON."); }
  validate(kind, value);
  return { id, revision: snapshot.revision, value };
}

export async function saveSetting(root: string, kind: SettingKind, id: string, value: Record<string, unknown>, revision: string | null) {
  validate(kind, value);
  const source = JSON.stringify(value, null, 2) + "\n";
  if (revision === null) {
    const path = await settingPath(root, kind, id, true);
    try { await publishNewFile(path, source); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new StudioError("invalid", "A project file with this name already exists.");
      throw error;
    }
  } else {
    await replaceProjectFile(() => settingPath(root, kind, id), id, source, revision);
  }
  return { id, revision: scriptRevision(source), value };
}

export async function findObjectUses(root: string, id: string, plugins?: PluginKeywords) {
  await settingPath(root, "object", id);
  const { objectReferences } = await import("./script-view.ts");
  const uses: { file: string; line: number }[] = [];
  for (const name of await listTestCases(root)) {
    const test = await readTestCase(root, name);
    for (const line of objectReferences(test.source, id)) uses.push({ file: "Test Cases/" + name, line });
  }
  const files = new Set<string>();
  for (const name of [...await listProjectKeywords(root), ...Object.keys(plugins ?? {})]) {
    files.add(await locateProjectKeyword(root, name, plugins));
  }
  for (const file of files) {
    const keyword = await loadScript(file, relative(root, file).split(sep).join("/"));
    for (const line of objectReferences(keyword.source, id)) uses.push({ file: keyword.id, line });
  }
  return uses;
}

export async function previewObject(root: string, demo: boolean, profile: string, browserName: BrowserName, path: string, value: Record<string, unknown>) {
  const spec = validate("object", value).objects.selected;
  if (!spec) throw new StudioError("invalid", "Use the matching Android or Windows Object Spy to inspect a native control.");
  const project = await readProject(join(root, "project.studio.json"), profile);
  const address = profileUrl(project.profile.baseUrl, path);
  const browser = await launchBrowser(browserName);
  try {
    const context = await browser.newContext();
    if (demo) await context.route("**/*", route => new URL(route.request().url()).origin === "https://studio-fixture.test"
      ? route.fulfill(fixtureResponse(route.request().url())) : route.abort());
    const page = await context.newPage();
    const response = await page.goto(address, { timeout: project.profile.navigationTimeoutMs ?? project.profile.timeoutMs, waitUntil: "domcontentloaded" });
    if (!response?.ok()) throw new StudioError("blocked", "The selected page could not be opened for preview.");
    return await Promise.all([spec, ...(spec.alternatives ?? [])].map(locator => compileLocator(page, locator).count()));
  } finally { await browser.close(); }
}
