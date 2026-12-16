import { lstat, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { StudioError } from "../core/model.ts";
import { readProject } from "../core/project.ts";
import type { RunRequest, RunTarget } from "../runner/saved-test.ts";
export type { RunRequest, RunTarget } from "../runner/saved-test.ts";
export { runStudioTest } from "./run-case.ts";
import { reportsFolder, savedReportHtml } from "./run-case.ts";
import { writeRunHistory } from "./history.ts";
import type { BrowserName } from "../engine-web/browser.ts";
import { browserNames } from "../engine-web/browser.ts";
import { analyzeScript, insertKeyword, insertVariable, moveKeyword, removeKeyword, updateKeywordArguments, updateVariable, usesCurrentCaseTypes, wrapKeyword } from "./script-view.ts";
import type { ArgumentValue, StepWrapper, VariableValue } from "./script-view.ts";
import { createTestCase, ensureCaseTypes, listApiIds, listTestCases, readTestCase, saveTestCase } from "./project-files.ts";
import { renderCase } from "../core/test-source.ts";
import { createProject } from "./create-project.ts";
import { findObjectUses, openSetting, previewObject, saveSetting } from "./project-settings.ts";
import type { SettingKind } from "./project-settings.ts";
import { listProjectKeywords } from "../core/project-keywords.ts";
import type { PluginKeywords } from "../core/plugins.ts";
import type { GroupRequest, NewCollection, NewSuite } from "./run-group.ts";
import type { DataSource } from "../runner/suite.ts";

const profilePattern = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const browsers = new Set<BrowserName>(browserNames);

export type Edit =
  | { kind: "update"; row: number; values: ArgumentValue[] }
  | { kind: "insert"; before: number; name: string; args: unknown[] }
  | { kind: "remove"; row: number }
  | { kind: "move"; from: number; to: number }
  | { kind: "insertVariable"; name: string; value: VariableValue }
  | { kind: "updateVariable"; row: number; value: VariableValue }
  | { kind: "wrap"; row: number; wrapper: StepWrapper };

export function editScript(source: string, revision: string, edit: Edit) {
  switch (edit.kind) {
    case "update": return updateKeywordArguments(source, revision, edit.row, edit.values);
    case "insert": return insertKeyword(source, revision, edit.before, edit.name, edit.args);
    case "remove": return removeKeyword(source, revision, edit.row);
    case "move": return moveKeyword(source, revision, edit.from, edit.to);
    case "insertVariable": return insertVariable(source, revision, edit.name, edit.value);
    case "updateVariable": return updateVariable(source, revision, edit.row, edit.value);
    case "wrap": return wrapKeyword(source, revision, edit.row, edit.wrapper);
    default: throw new StudioError("invalid", "Unsupported edit.");
  }
}

export type RecordRequest = { profile: string; browser: BrowserName; path: string };
export type RecordTarget = RecordRequest & { root: string; demo: boolean };


export class StudioSession {
  private root: string | undefined;
  private demo = false;
  private pluginKeywords?: PluginKeywords;

  private projectRoot(): string {
    if (!this.root) throw new StudioError("invalid", "Open a project first.");
    return this.root;
  }

  async openProject(folder: string, demo = false) {
    const root = resolve(folder);
    const [cases, keywords, requests, schemas] = await Promise.all([
      listTestCases(root), listProjectKeywords(root), listApiIds(root, "Request Objects"), listApiIds(root, "Response Schemas")
    ]);
    const profileDir = join(root, "Profiles");
    let profiles: string[];
    try {
      const info = await lstat(profileDir);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Invalid directory.");
      const entries = await readdir(profileDir, { withFileTypes: true });
      profiles = entries
        .filter(entry => entry.isFile() && entry.name.endsWith(".json"))
        .map(entry => entry.name.slice(0, -5)).filter(name => profilePattern.test(name)).sort();
    } catch {
      throw new StudioError("invalid", "Could not open the project Profiles folder.");
    }
    const firstProfile = profiles.includes("healthy") && demo ? "healthy" : profiles[0];
    if (!firstProfile) throw new StudioError("invalid", "This project has no JSON profiles.");
    const project = await readProject(join(root, "project.studio.json"), firstProfile);
    this.pluginKeywords = project.pluginKeywords;
    this.root = root;
    this.demo = demo;
    return { name: project.name, cases, keywords: [...keywords, ...Object.keys(this.pluginKeywords ?? {})].sort(), requests, schemas, profiles, objects: Object.keys(project.objects).sort(),
      windowsObjects: Object.keys(project.windowsObjects ?? {}).sort(), mobileObjects: Object.keys(project.mobileObjects ?? {}).sort(), firstProfile, demo };
  }

  async openCase(id: string) {
    const snapshot = await readTestCase(this.projectRoot(), id);
    return { ...snapshot, view: analyzeScript(snapshot.source) };
  }

  async gitStatus() {
    const { gitStatus } = await import("./git.ts");
    return gitStatus(this.projectRoot());
  }

  async changeGit(action: import("./git.ts").GitAction) {
    const { changeGit } = await import("./git.ts");
    return changeGit(this.projectRoot(), action);
  }

  async readiness(request: import("../runner/readiness.ts").ReadinessRequest) {
    const { checkReadiness } = await import("../runner/readiness.ts");
    return checkReadiness(join(this.projectRoot(), "project.studio.json"), request, this.demo);
  }

  async startWindowsSpy(profile: string) {
    const { startWindowsSpy } = await import("../engine-desktop/spy.ts");
    return startWindowsSpy(await readProject(join(this.projectRoot(), "project.studio.json"), profile), this.demo);
  }

  refreshProject() { return this.openProject(this.projectRoot(), this.demo); }

  async listGroups() {
    const { listGroups } = await import("./run-group.ts");
    return listGroups(this.projectRoot());
  }

  async listDataFiles() {
    const { listDataFiles } = await import("./run-group.ts");
    return listDataFiles(this.projectRoot());
  }

  async dataColumns(file: string | DataSource) {
    const { dataColumns } = await import("./run-group.ts");
    return dataColumns(this.projectRoot(), file);
  }

  async createSuite(input: NewSuite) {
    const { createSuite } = await import("./run-group.ts");
    return createSuite(this.projectRoot(), input);
  }

  async createCollection(input: NewCollection) {
    const { createCollection } = await import("./run-group.ts");
    return createCollection(this.projectRoot(), input);
  }

  async groupTarget(request: GroupRequest) {
    const { groupTarget } = await import("./run-group.ts");
    return groupTarget(this.projectRoot(), this.demo, request);
  }

  reportHtml(id: string) { return savedReportHtml(this.projectRoot(), id); }
  async historyReport() { return (await writeRunHistory(await reportsFolder(this.projectRoot(), true))).file; }

  async newProject(parent: string, name: string, baseUrl: string) {
    return this.openProject(await createProject(parent, name, baseUrl));
  }

  async newCase(name: string) {
    const snapshot = await createTestCase(this.projectRoot(), name, renderCase("testCase"), true);
    return { ...snapshot, view: analyzeScript(snapshot.source) };
  }

  openSetting(kind: SettingKind, id: string) {
    return openSetting(this.projectRoot(), kind, id);
  }

  objectUses(id: string) { return findObjectUses(this.projectRoot(), id, this.pluginKeywords); }

  previewObject(profile: string, browser: BrowserName, path: string, value: Record<string, unknown>) {
    if (!browsers.has(browser)) throw new StudioError("invalid", "Select an available browser.");
    return previewObject(this.projectRoot(), this.demo, profile, browser, path, value);
  }

  saveSetting(kind: SettingKind, id: string, value: Record<string, unknown>, revision: string | null) {
    return saveSetting(this.projectRoot(), kind, id, value, revision);
  }

  async saveCase(id: string, source: string, diskRevision: string) {
    if (usesCurrentCaseTypes(source)) await ensureCaseTypes(this.projectRoot());
    const snapshot = await saveTestCase(this.projectRoot(), id, source, diskRevision);
    return { ...snapshot, view: analyzeScript(snapshot.source) };
  }

  async edit(source: string, revision: string, edit: Edit) {
    const edited = editScript(source, revision, edit);
    return { source: edited, view: analyzeScript(edited) };
  }

  async runTarget(request: RunRequest): Promise<RunTarget> {
    const root = this.projectRoot();
    const snapshot = await readTestCase(root, request.id);
    if (snapshot.revision !== request.revision) throw new StudioError("invalid", "The test changed on disk. Reload it before running.");
    if (!browsers.has(request.browser)) throw new StudioError("invalid", "Unknown browser.");
    if (!profilePattern.test(request.profile)) throw new StudioError("invalid", "Unknown profile.");
    return { id: request.id, revision: request.revision, profile: request.profile, browser: request.browser, root, demo: this.demo };
  }

  recordTarget(request: RecordRequest): RecordTarget {
    const root = this.projectRoot();
    if (!browsers.has(request.browser) || !profilePattern.test(request.profile)) {
      throw new StudioError("invalid", "Select an available recording browser and profile.");
    }
    return { ...request, root, demo: this.demo };
  }
}
