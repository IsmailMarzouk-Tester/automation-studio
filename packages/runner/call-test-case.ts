import { AsyncLocalStorage } from "node:async_hooks";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { StudioError } from "../core/model.ts";
import type { Profile, TestContext, TestScript } from "../core/model.ts";
import { loadScript, locateScript } from "../core/test-case.ts";
import { locateProjectKeyword } from "../core/project-keywords.ts";
import type { PluginKeywords } from "../core/plugins.ts";

type Variables = Profile["variables"];
type CallKind = "test" | "keyword";
type Frame = { path: string; trail: { kind: CallKind; id: string }[]; variables: Variables; parent?: Frame };

function samePath(first: string, second: string): boolean {
  return process.platform === "win32" ? first.toLowerCase() === second.toLowerCase() : first === second;
}

export function bindVariables(current: Variables, overrides: unknown, label: string): Variables {
  if (overrides === undefined) return current;
  let values = overrides;
  if (typeof values === "string") {
    try { values = JSON.parse(values); }
    catch { throw new StudioError("invalid", label + " inputs must be a JSON object."); }
  }
  if (!values || typeof values !== "object" || Array.isArray(values) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(values))) {
    throw new StudioError("invalid", label + " inputs must be an object of scalar values.");
  }
  const entries = Object.entries(values);
  if (entries.some(([name, value]) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ||
      !(typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))))) {
    throw new StudioError("invalid", label + " inputs need identifier keys and string, number, or boolean values.");
  }
  return Object.freeze({ ...current, ...Object.fromEntries(entries) });
}

export function createCaseCalls(input: {
  root?: string; scriptFile: string; variables: Variables; signal: AbortSignal; runId: string; pluginKeywords?: PluginKeywords;
}) {
  const frames = new AsyncLocalStorage<Frame>();
  const root: Frame = { path: resolve(input.scriptFile), trail: [], variables: input.variables };
  const pending = new WeakSet<Frame>();
  const current = () => frames.getStore() ?? root;

  async function invoke(kind: CallKind, web: TestContext, id: string, overrides?: Variables | string) {
    input.signal.throwIfAborted();
    const label = kind === "test" ? "Called test" : "Custom keyword";
    if (!input.root || typeof id !== "string") throw new StudioError("invalid", label + " requires a project and an ID.");
    const parent = current();
    if (pending.has(parent)) throw new StudioError("invalid", "Await each test or keyword call before starting another in the same browser.");
    if (parent.trail.length >= 16) throw new StudioError("invalid", "The test and keyword call chain exceeds 16 levels.");
    pending.add(parent);
    try {
      const variables = bindVariables(parent.variables, overrides, label);
      const path = await (kind === "test" ? locateScript(input.root, id) : locateProjectKeyword(input.root, id, input.pluginKeywords));
      const trail = [...parent.trail, { kind, id }];
      for (let ancestor: Frame | undefined = parent; ancestor; ancestor = ancestor.parent) {
        if (samePath(ancestor.path, path)) throw new StudioError("invalid", `Recursive ${kind} call: ` + trail.map(item => item.id).join(" -> "));
      }
      const snapshot = await loadScript(path, id);
      const url = pathToFileURL(path);
      url.searchParams.set("revision", snapshot.revision);
      url.searchParams.set("run", input.runId);
      input.signal.throwIfAborted();
      let script: TestScript;
      try {
        const loaded = await import(url.href);
        if (typeof loaded.default !== "function") throw new Error("Missing default export.");
        script = loaded.default;
      } catch {
        throw new StudioError("invalid", label + " " + id + " must export a default function.");
      }
      input.signal.throwIfAborted();
      await frames.run({ path, variables, trail, parent }, () => script(web, variables));
    } finally {
      pending.delete(parent);
    }
  }

  return {
    call: (web: TestContext, id: string, inputs?: Variables | string) => invoke("test", web, id, inputs),
    callKeyword: (web: TestContext, id: string, inputs?: Variables | string) => invoke("keyword", web, id, inputs),
    variables: () => current().variables,
    trail: () => current().trail
  };
}
