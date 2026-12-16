import { StudioError } from "../core/model.ts";
import type { LocatorSpec, Step } from "../core/model.ts";
import type { SettingFile } from "./project-settings.ts";

export function canReviewLocator(step: Step) {
  const change = step.locatorFallback;
  return step.status === "passed" && typeof step.target === "string" && !!step.target &&
    !step.target.includes("[REDACTED]") && !!change && /^[a-f0-9]{64}$/.test(change.revision ?? "") &&
    [change.primary, change.used].every(spec => typeof spec?.value === "string" && !spec.value.includes("[REDACTED]"));
}

function matches(raw: Record<string, unknown>, spec: LocatorSpec) {
  return raw.kind === spec.kind && raw.value === spec.value && (spec.kind !== "role" || raw.role === spec.role);
}

export function prepareLocatorReview(step: Step, file: SettingFile): Record<string, unknown> {
  const change = step.locatorFallback;
  if (!change || !canReviewLocator(step) || step.target !== file.id) {
    throw new StudioError("invalid", "This step has no reviewable locator change.");
  }
  if (change.revision !== file.revision) {
    throw new StudioError("invalid", "This object changed since the test ran. Run the test again before reviewing it.");
  }
  const { kind, value, role, alternatives, ...metadata } = file.value;
  if (!matches(file.value, change.primary) || matches(file.value, change.used) || !Array.isArray(alternatives)) {
    throw new StudioError("invalid", "The reported locators do not match this repository object.");
  }
  const index = alternatives.findIndex(entry => entry && matches(entry, change.used));
  if (index < 0) throw new StudioError("invalid", "The proposed locator is missing from the repository object.");
  const chosen = alternatives[index] as Record<string, unknown>;
  for (const key of Object.keys(chosen)) {
    if (key === "alternatives" || (Object.hasOwn(metadata, key) && JSON.stringify(metadata[key]) !== JSON.stringify(chosen[key]))) {
      throw new StudioError("invalid", "The locator has conflicting metadata. Review this object in the repository editor.");
    }
  }
  const previous = { kind, value, ...(role === undefined ? {} : { role }) };
  return { ...metadata, ...chosen, alternatives: [previous, ...alternatives.filter((_, position) => position !== index)] };
}
