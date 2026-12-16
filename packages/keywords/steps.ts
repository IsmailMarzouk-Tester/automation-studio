import { StudioError } from "../core/model.ts";
import type { Result, Step, StepProgress } from "../core/model.ts";

export function explain(error: unknown, target?: string): StudioError {
  if (error instanceof StudioError) return error;
  if (error instanceof Error && error.message.includes("strict mode violation")) {
    return new StudioError("failed", "The locator matched multiple elements: " + target);
  }
  if (error instanceof Error && error.name === "TimeoutError") return new StudioError("failed", "Timed out waiting for " + (target ?? "the page") + ".");
  return new StudioError("failed", "The browser or test script raised an unexpected error.");
}

export function createSteps(result: Result, signal: AbortSignal, trail: () => { kind: "test" | "keyword"; id: string }[],
  onStep?: (progress: StepProgress) => void) {
  function notify(event: StepProgress) {
    try { onStep?.(event); } catch { /* A closed viewer cannot change a test result. */ }
  }
  return async function step<T>(action: Step["action"], run: (row: Step) => Promise<T>, target?: string): Promise<T> {
    signal.throwIfAborted();
    const clock = performance.now();
    const row: Step = { action, target, status: "failed", durationMs: 0 };
    for (const { kind, id } of trail()) (row[kind === "test" ? "casePath" : "keywordPath"] ??= []).push(id);
    const index = result.steps.push(row) - 1;
    if (onStep) notify({ index, action, status: "running", durationMs: 0 });
    try {
      const value = await run(row);
      signal.throwIfAborted();
      row.status = "passed";
      return value;
    } catch (cause) {
      const error = explain(signal.aborted ? signal.reason : cause, target);
      row.failureOutcome = error.outcome;
      row.reason = error.message;
      throw error;
    } finally {
      row.durationMs = Math.round(performance.now() - clock);
      if (onStep) notify({ index, action, status: row.status, durationMs: row.durationMs });
    }
  };
}
export type RecordStep = ReturnType<typeof createSteps>;
