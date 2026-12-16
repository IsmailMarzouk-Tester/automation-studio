import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { StudioError } from "../core/model.ts";
import type { BrowserName } from "../engine-web/browser.ts";
import { browserNames } from "../engine-web/browser.ts";
import { projectFileName, readSuiteFile } from "./suite-data.ts";
import { groupOutcome, mapWithLimit, runSuite } from "./suite.ts";
import type { GroupOutcome } from "./suite.ts";

type Target = { suite: string; profile: string; browser: BrowserName; tags?: string[] };
type Collection = { name: string; parallel: number; targets: Target[] };

const browsers = new Set<string>(browserNames);

export function parseCollection(text: string): Collection {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new StudioError("invalid", "Collection must contain valid JSON."); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new StudioError("invalid", "Collection must be an object.");
  const data = raw as Record<string, unknown>;
  const parallel = data.parallel ?? 1;
  if (data.schemaVersion !== 1 || typeof data.name !== "string" || !data.name.trim() || !Array.isArray(data.targets) ||
      !data.targets.length || typeof parallel !== "number" || !Number.isSafeInteger(parallel) || parallel < 1 || parallel > 8) {
    throw new StudioError("invalid", "Collection requires schemaVersion 1, a name, targets, and parallel from 1 to 8.");
  }
  const targets = data.targets.map((target: unknown): Target => {
    if (!target || typeof target !== "object" || Array.isArray(target)) throw new StudioError("invalid", "Invalid collection target.");
    const { suite, profile, browser, tags } = target as Record<string, unknown>;
    if (typeof suite !== "string" || typeof profile !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(profile) ||
        typeof browser !== "string" || !browsers.has(browser) ||
        (tags !== undefined && (!Array.isArray(tags) || tags.some(tag => typeof tag !== "string" || !tag.trim())))) {
      throw new StudioError("invalid", "Each collection target requires a suite, profile and supported browser.");
    }
    return { suite: projectFileName(suite, ".json"), profile, browser: browser as BrowserName, tags: tags as string[] | undefined };
  });
  return { name: data.name, parallel, targets };
}

export async function runCollection(input: { manifest: string; filename: string; demo?: boolean; signal?: AbortSignal; evidenceOutput?: string; reportOutput?: string | null; recordVideo?: boolean }) {
  const startedAt = new Date().toISOString();
  const root = dirname(resolve(input.manifest));
  const collection = parseCollection(await readSuiteFile(root, "Test Suite Collections", projectFileName(input.filename, ".json")));
  const targets = await mapWithLimit(collection.targets, collection.parallel, async target => {
    if (input.signal?.aborted) return { ...target, outcome: "cancelled" as GroupOutcome };
    try {
      const report = await runSuite({
        manifest: input.manifest, filename: target.suite, profile: target.profile, browser: target.browser,
          tags: target.tags, parallel: 1, demo: input.demo, signal: input.signal, evidenceOutput: input.evidenceOutput, reportOutput: input.reportOutput, recordVideo: input.recordVideo
      });
      return { ...target, outcome: report.outcome, report };
    } catch (cause) {
      return {
        ...target, outcome: (cause instanceof StudioError ? cause.outcome : "invalid") as GroupOutcome,
        reason: cause instanceof StudioError ? cause.message : "The suite target could not be loaded."
      };
    }
  });
  return { schemaVersion: 1 as const, id: randomUUID(), startedAt, name: collection.name, outcome: groupOutcome(targets), targets };
}
