import { readFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { StudioError } from "../core/model.ts";
import type { Result } from "../core/model.ts";
import type { runSuite } from "../runner/suite.ts";
import type { runCollection } from "../runner/suite-collection.ts";
import { openSetting, saveSetting } from "../studio/project-settings.ts";
import { canReviewLocator, prepareLocatorReview } from "../studio/locator-review.ts";

type Suite = Awaited<ReturnType<typeof runSuite>>;
type Collection = Awaited<ReturnType<typeof runCollection>>;

function selectAttempt(report: Result | Suite | Collection, runId?: string): Result {
  if (report?.schemaVersion !== 1) throw new StudioError("invalid", "Unsupported report version.");
  if ("steps" in report && Array.isArray(report.steps) && (!runId || report.id === runId)) return report;
  if (!runId) throw new StudioError("invalid", "Select the attempt from the report with --run-id.");
  const suites: Suite[] = "targets" in report ? report.targets.flatMap(target => "report" in target && target.report ? [target.report] : []) :
    "cases" in report ? [report] : [];
  const attempts = suites.flatMap(suite => suite.cases.flatMap(entry => entry.attempts.filter(attempt => attempt.id === runId)));
  if (attempts.length !== 1) throw new StudioError("invalid", "The run ID must match one attempt in this report.");
  return attempts[0];
}

export async function reviewLocator(manifest: string, report: string | undefined, position: string | undefined, apply: boolean, runId?: string) {
  if (basename(manifest) !== "project.studio.json" || !report || !position || !/^[1-9]\d*$/.test(position)) {
    throw new StudioError("invalid", "Supply a project manifest, a result.json and a one-based step number.");
  }
  const root = dirname(resolve(manifest));
  const project = JSON.parse(await readFile(manifest, "utf8"));
  if (project?.schemaVersion !== 1 || typeof project.name !== "string") throw new StudioError("invalid", "Invalid project manifest.");
  const result = selectAttempt(JSON.parse(await readFile(report, "utf8")), runId);
  const step = result.steps[Number(position) - 1];
  if (!step || !canReviewLocator(step)) throw new StudioError("invalid", "This report step has no reviewable locator change.");
  const file = await openSetting(root, "object", step.target!);
  const value = prepareLocatorReview(step, file);
  if (apply) await saveSetting(root, "object", file.id, value, file.revision);
  return { object: file.id, primary: step.locatorFallback!.primary, proposed: step.locatorFallback!.used, applied: apply };
}
