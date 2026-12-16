import { lstat, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { StudioError } from "../core/model.ts";
import type { Result, StepProgress } from "../core/model.ts";
import { regularDirectory } from "../core/test-case.ts";
import { writeReports } from "../reporter/report.ts";
import { runSavedTest } from "../runner/saved-test.ts";
import type { RunTarget } from "../runner/saved-test.ts";

export type StudioResult = Result & { reportSaved?: boolean };

export async function reportsFolder(root: string, create: boolean) {
  await regularDirectory(root);
  const folder = join(root, "Reports");
  if (create) {
    try { await mkdir(folder); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw new StudioError("blocked", "Could not create the project's Reports folder."); }
  }
  await regularDirectory(folder);
  if (create) {
    try { await regularDirectory(join(folder, "evidence")); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  return folder;
}

export async function savedReportHtml(root: string, id: string) {
  if (typeof id !== "string" || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) {
    throw new StudioError("invalid", "Choose a saved Studio run.");
  }
  const folder = join(await reportsFolder(root, false), id);
  try {
    await regularDirectory(folder);
    const file = join(folder, "report.html");
    const info = await lstat(file);
    if (info.isFile() && !info.isSymbolicLink()) return file;
  } catch { /* The saved report can have been moved since playback. */ }
  throw new StudioError("invalid", "The report file is no longer in this project.");
}

export async function runStudioTest(target: RunTarget, signal?: AbortSignal, onStep?: (event: StepProgress) => void): Promise<StudioResult> {
  const output = await reportsFolder(target.root, true).catch(() => null);
  const result = await runSavedTest({ ...target, reportOutput: output, evidenceOutput: output ? target.evidenceOutput : undefined }, signal, onStep);
  if (!output) return { ...result, reportSaved: false };
  try {
    await reportsFolder(target.root, false);
    await writeReports(result, output);
    return { ...result, reportSaved: true };
  } catch {
    return { ...result, reportSaved: false };
  }
}
