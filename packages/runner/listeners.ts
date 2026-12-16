import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { StudioError } from "../core/model.ts";
import type { ListenerEvent, ListenerPhase, Project } from "../core/model.ts";
import { loadScript, regularDirectory, validPart } from "../core/test-case.ts";

export async function untilAbort<T>(signal: AbortSignal, action: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let reject!: (reason: unknown) => void;
  const aborted = new Promise<never>((_, rejectPromise) => { reject = rejectPromise; });
  const stop = () => reject(signal.reason);
  signal.addEventListener("abort", stop, { once: true });
  try { return await Promise.race([Promise.resolve().then(() => { signal.throwIfAborted(); return action(); }), aborted]); }
  finally { signal.removeEventListener("abort", stop); }
}

type Scope = "Test" | "Suite";
type Context = { id: string; signal: AbortSignal };
type Hook<C> = (context: C, outcome?: string) => unknown;
type Listener<C> = { name: string; before?: Hook<C>; after?: Hook<C> };

async function load<C>(project: Project, runId: string, scope: Scope, signal: AbortSignal): Promise<Listener<C>[]> {
  if (!project.listeners?.length) return [];
  if (!project.root) throw new StudioError("invalid", "Listeners require a test project directory.");
  const folder = join(project.root, "Test Listeners");
  try { await regularDirectory(folder); }
  catch { throw new StudioError("invalid", "Could not open the project's Test Listeners directory."); }
  const listeners: Listener<C>[] = [];
  const phases = ["beforeTest", "afterTest", "beforeSuite", "afterSuite"] as const;
  for (const name of project.listeners) {
    signal.throwIfAborted();
    try {
      if (!validPart(name) || !name.endsWith(".ts") || name.endsWith(".d.ts")) throw new Error();
      const filename = join(folder, name);
      const info = await lstat(filename);
      if (!info.isFile() || info.isSymbolicLink()) throw new Error();
      const snapshot = await loadScript(filename, name);
      const url = pathToFileURL(filename);
      url.searchParams.set("revision", snapshot.revision);
      url.searchParams.set("listenerRun", runId);
      const module: Partial<Record<ListenerPhase, Hook<C>>> = await untilAbort(signal, () => import(url.href));
      if (!phases.some(phase => typeof module[phase] === "function") ||
          phases.some(phase => module[phase] !== undefined && typeof module[phase] !== "function")) throw new Error();
      listeners.push({ name, before: module[`before${scope}`], after: module[`after${scope}`] });
    } catch {
      signal.throwIfAborted();
      throw new StudioError("invalid", "Could not load listener " + name + ". Export named listener functions from a local TypeScript file.");
    }
  }
  return listeners;
}

export async function listenerRun<C extends Context>(project: Project, scope: Scope, context: C,
  options: { hookTimeoutMs?: number; checkSteps?: () => () => void } = {}) {
  const loadTimeout = options.hookTimeoutMs === undefined ? undefined : AbortSignal.timeout(options.hookTimeoutMs);
  const loadSignal = loadTimeout ? AbortSignal.any([context.signal, loadTimeout]) : context.signal;
  const listeners = await load<C>(project, context.id, scope, loadSignal).catch(error => {
    if (loadTimeout?.aborted && !context.signal.aborted) throw new StudioError("invalid", "Loading test listeners timed out.");
    throw error;
  });
  const events: ListenerEvent[] = [];
  const active: Listener<C>[] = [];

  async function invoke(listener: Listener<C>, phase: ListenerPhase, hook: Hook<C>, outcome?: string) {
    const timeout = options.hookTimeoutMs === undefined ? undefined : AbortSignal.timeout(options.hookTimeoutMs);
    const signal = timeout ? AbortSignal.any([context.signal, timeout]) : context.signal;
    const check = options.checkSteps?.();
    let failure: StudioError | undefined;
    try {
      await untilAbort(signal, async () => hook(Object.freeze({ ...context, signal }), outcome));
      check?.();
    } catch {
      const abort = context.signal.reason;
      const cancelled = context.signal.aborted && (!(abort instanceof StudioError) || abort.outcome === "cancelled");
      const timedOut = timeout?.aborted || (context.signal.aborted && !cancelled);
      failure = new StudioError(cancelled ? "cancelled" : "failed", `${listener.name} ${phase} ${cancelled ? "was cancelled" : timedOut ? "timed out" : "failed"}.`);
    }
    events.push({ listener: listener.name, phase, outcome: failure?.outcome === "cancelled" ? "cancelled" : failure ? "failed" : "passed",
      ...(failure ? { reason: failure.message } : {}) });
    return failure;
  }

  return {
    events,
    async before() {
      for (const listener of listeners) {
        context.signal.throwIfAborted();
        active.push(listener);
        if (!listener.before) continue;
        const failure = await invoke(listener, `before${scope}`, listener.before);
        if (failure) throw failure;
      }
    },
    async after(outcome: string) {
      for (const listener of active.reverse()) {
        if (context.signal.aborted) break;
        if (listener.after) await invoke(listener, `after${scope}`, listener.after, outcome);
      }
    }
  };
}
