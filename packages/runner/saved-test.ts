import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { StudioError } from "../core/model.ts";
import type { Profile, StepProgress, TestScript } from "../core/model.ts";
import { readProject } from "../core/project.ts";
import { readTestCase } from "../core/test-case.ts";
import { browserNames } from "../engine-web/browser.ts";
import type { BrowserName } from "../engine-web/browser.ts";
import { runTest } from "./run.ts";

export type RunRequest = { id: string; revision: string; profile: string; browser: BrowserName };
export type RunTarget = RunRequest & { root: string; demo: boolean; variables?: Profile["variables"]; instance?: string; reportOutput?: string | null; evidenceOutput?: string; recordVideo?: boolean };

export async function runSavedTest(target: RunTarget, signal?: AbortSignal, onStep?: (event: StepProgress) => void) {
  if (!browserNames.includes(target.browser)) throw new StudioError("invalid", "Unknown browser.");
  const snapshot = await readTestCase(target.root, target.id);
  if (snapshot.revision !== target.revision) throw new StudioError("invalid", "The test changed on disk. Reload it before running.");
  const manifest = join(target.root, "project.studio.json");
  const project = await readProject(manifest, target.profile);
  if (target.variables) {
    project.profile.variables = Object.freeze({ ...project.profile.variables, ...target.variables });
  }
  const scriptFile = join(target.root, "Test Cases", ...target.id.split("/"));
  let script: TestScript;
  try {
    const url = pathToFileURL(scriptFile);
    url.searchParams.set("revision", snapshot.revision);
    if (target.instance) url.searchParams.set("instance", target.instance);
    const imported = await import(url.href);
    if (typeof imported.default !== "function") throw new Error("Missing default export.");
    script = imported.default;
  } catch {
    throw new StudioError("invalid", "The test's TypeScript could not be loaded. Check its default export and imports.");
  }
  if ((await readTestCase(target.root, target.id)).revision !== snapshot.revision) {
    throw new StudioError("invalid", "The test changed while loading. Reload it before running.");
  }
  return runTest({ project, script, profileName: target.profile, scriptFile, source: { file: target.id, sha256: snapshot.revision }, browserName: target.browser,
    demo: target.demo, reportOutput: target.reportOutput, evidenceOutput: target.evidenceOutput, recordVideo: target.recordVideo, signal, onStep });
}
