import type { StudioResult as Result } from "./run-case.ts";
import type { ScriptSnapshot } from "../core/test-case.ts";
import type { ScriptView } from "./script-view.ts";

export type OpenCase = ScriptSnapshot & { view: ScriptView };
export type CaseBuffer = {
  draft: OpenCase; source: string; view: ScriptView; mode: "manual" | "script"; selected: number;
  history: { past: string[]; future: string[] }; result: Result | null;
};

export function untouched(draft: OpenCase): CaseBuffer {
  return { draft, source: draft.source, view: draft.view, mode: "manual", selected: 0, history: { past: [], future: [] }, result: null };
}

export async function reopenBuffer(id: string, cached: CaseBuffer | undefined, read: (id: string) => Promise<OpenCase>) {
  if (cached && cached.source !== cached.draft.source) return cached;
  const disk = await read(id);
  return cached?.draft.revision === disk.revision ? cached : untouched(disk);
}
