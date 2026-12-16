import { randomUUID } from "node:crypto";
import { lstat, mkdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { LocatorSpec, Project } from "../core/model.ts";
import { StudioError } from "../core/model.ts";
import { renderRecording } from "../recorder/record.ts";
import type { CaptureResult } from "../recorder/record.ts";
import { createTestCase } from "./project-files.ts";

import { recordingDraftHeader } from "../core/test-source.ts";
export { recordingDraftHeader } from "../core/test-source.ts";

function locatorIdentity(locator: LocatorSpec) {
  return JSON.stringify([locator.kind, locator.value, locator.kind === "role" ? locator.role : null]);
}

function readableName(value: string) {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "element";
}

export async function saveRecording(project: Project & { root: string }, name: string, recording: CaptureResult) {
  if (!recording.steps.some(step => step.name !== "openBrowser")) {
    throw new StudioError("invalid", "Record an interaction or verification before saving.");
  }

  const repository = join(project.root, "Object Repository");
  const info = await lstat(repository);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new StudioError("invalid", "Use a regular Object Repository folder.");

  const existing = new Map<string, string>();
  const sorted = Object.entries(project.objects).sort(([first], [second]) => first.localeCompare(second));
  for (const [id, locator] of sorted) {
    const identity = locatorIdentity(locator);
    if (!existing.has(identity)) existing.set(identity, id);
  }

  const group = "recording-" + randomUUID();
  const folder = join(repository, group);
  const mapped = new Map<string, string>();
  const createdFiles: string[] = [];
  let createdFolder = false;
  try {
    const steps = [];
    for (const step of recording.steps) {
      if (step.name === "openBrowser") {
        steps.push(step);
        continue;
      }
      const original = step.args[0];
      const locator = Object.hasOwn(recording.objects, original) ? recording.objects[original] : undefined;
      if (!locator) throw new StudioError("invalid", "A recording step has no matching locator.");
      let id = mapped.get(original);
      if (!id) {
        const identity = locatorIdentity(locator);
        id = existing.get(identity);
        if (!id) {
          if (!createdFolder) {
            await mkdir(folder);
            createdFolder = true;
          }
          const filename = readableName(locator.value) + "-" + (createdFiles.length + 1);
          id = group + "/" + filename;
          const path = join(folder, filename + ".json");
          await writeFile(path, JSON.stringify(locator, null, 2) + "\n", { flag: "wx" });
          createdFiles.push(path);
          existing.set(identity, id);
        }
        mapped.set(original, id);
      }
      steps.push({ ...step, args: [id, ...step.args.slice(1)] });
    }
    const draft = !steps.some(step => step.name.startsWith("verify"));
    const saved = await createTestCase(project.root, name, (draft ? recordingDraftHeader : "") + renderRecording(steps), true);
    return {
      ...saved,
      createdObjects: createdFiles.length,
      draft,
      requiredSecrets: recording.requiredSecrets,
      issues: recording.issues
    };
  } catch (cause) {
    for (const path of createdFiles) await unlink(path).catch(() => undefined);
    if (createdFolder) await rmdir(folder).catch(() => undefined);
    throw cause;
  }
}
