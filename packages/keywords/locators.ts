import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import type { FrameLocator, Locator, Page } from "playwright";
import { StudioError } from "../core/model.ts";
import type { LocatorSpec, Step, TestObject } from "../core/model.ts";

type Scope = Page | FrameLocator;

export function compileLocator(scope: Scope, spec: LocatorSpec): Locator {
  if (spec.kind === "testId") return scope.getByTestId(spec.value);
  if (spec.kind === "label") return scope.getByLabel(spec.value, { exact: true });
  if (spec.kind === "role") return scope.getByRole(spec.role, { name: spec.value, exact: true });
  if (spec.kind === "css" || spec.kind === "xpath") return scope.locator(spec.kind + "=" + spec.value);
  throw new StudioError("invalid", "Unsupported locator kind.");
}

export async function resolveWebLocator(scope: Scope, object: TestObject, target: string, deadline: number,
  signal: AbortSignal, mayBeMissing: boolean): Promise<{ locator: Locator; fallback?: Step["locatorFallback"] }> {
  const { alternatives, ...primarySpec } = object;
  const primary = compileLocator(scope, primarySpec);
  if (!alternatives?.length) return { locator: primary };
  if (mayBeMissing) {
    // Check both representations so a stale primary cannot make an absent check pass.
    return { locator: alternatives.reduce((locator, spec) => locator.or(compileLocator(scope, spec)), primary) };
  }

  try {
    await primary.waitFor({ state: "attached", timeout: Math.max(1, Math.floor((deadline - performance.now()) / 2)) });
    return { locator: primary };
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "TimeoutError") throw error;
  }

  const candidates = alternatives.map(spec => ({ spec, locator: compileLocator(scope, spec) }));
  while (performance.now() < deadline) {
    signal.throwIfAborted();
    const primaryCount = await primary.count();
    if (primaryCount > 1) throw new StudioError("failed", "The primary locator matched multiple elements: " + target);
    if (primaryCount === 1) return { locator: primary };
    const matching: typeof candidates = [];
    for (const { spec, locator } of candidates) {
      const matches = await locator.count();
      if (matches > 1) throw new StudioError("failed", "A fallback locator matched multiple elements: " + target);
      if (matches === 1) matching.push({ locator, spec });
    }
    if (matching.length) {
      const [first, ...others] = matching;
      const distinct = others.length ? await others.reduce((all, item) => all.or(item.locator), first.locator).count() : 1;
      if (distinct > 1) throw new StudioError("failed", "Fallback locators identify different elements: " + target);
      if (distinct === 1) return { locator: first.locator, fallback: { primary: primarySpec, used: first.spec } };
    }
    const remaining = deadline - performance.now();
    if (remaining > 0) await delay(Math.min(50, remaining), undefined, { signal });
  }
  throw new StudioError("failed", "Timed out waiting for " + target + ".");
}
