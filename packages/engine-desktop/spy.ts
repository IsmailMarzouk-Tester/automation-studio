import { randomUUID } from "node:crypto";
import { StudioError } from "../core/model.ts";
import type { Project } from "../core/model.ts";
import type { WindowsObject } from "../core/windows.ts";
import { connectWindows, openWindows, reference } from "./windows.ts";
import type { ConnectWindows, WindowsSession } from "./windows.ts";
import { untilAbort } from "../runner/listeners.ts";
import { windowsFixture } from "../../fixtures/windows/fixture.ts";

export type InspectedControl = { depth: number; type: string; locator?: WindowsObject; protected: boolean };
export async function inspectControls(driver: WindowsSession, signal: AbortSignal, limit = 250, remember?: (id: string) => void) {
  const rows: InspectedControl[] = [];
  const visited = new Set<string>();
  const roots = await driver.findElements("xpath", "/*");
  const stack = roots.slice(0, limit).reverse().map(item => ({ id: reference(item), depth: 0 }));
  let truncated = roots.length > limit;
  while (stack.length && rows.length < limit) {
    signal.throwIfAborted();
    const { id, depth } = stack.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    if (!await driver.isElementDisplayed(id)) continue;
    const type = await driver.getElementTagName(id);
    const protectedField = String(await driver.getElementAttribute(id, "IsPassword")).toLowerCase() !== "false";
    const aid = await driver.getElementAttribute(id, "AutomationId");
    const name = !aid && !protectedField && !["edit", "document"].includes(type.toLowerCase()) ? await driver.getElementAttribute(id, "Name") : null;
    const candidate: WindowsObject | undefined = aid ? { kind: "automationId", value: aid } : name ? { kind: "name", value: name } : undefined;
    let locator: WindowsObject | undefined;
    if (candidate) {
      signal.throwIfAborted();
      const found = await driver.findElements(candidate.kind === "name" ? "name" : "accessibility id", candidate.value);
      if (found.length === 1 && reference(found[0]) === id) locator = candidate;
    }
    remember?.(id);
    rows.push({ depth, type, protected: protectedField, ...(locator ? { locator } : {}) });
    if (protectedField) continue;
    signal.throwIfAborted();
    const children = await driver.findElementsFromElement(id, "xpath", "./*");
    const space = limit - rows.length - stack.length;
    if (children.length > space) truncated = true;
    for (const child of children.slice(0, Math.max(0, space)).reverse()) stack.push({ id: reference(child), depth: depth + 1 });
  }
  signal.throwIfAborted();
  return { rows, truncated: truncated || stack.length > 0 };
}


export type WindowsView = Awaited<ReturnType<typeof inspectControls>> & { simulated: boolean; snapshot: string };
export async function startWindowsSpy(project: Project, demo: boolean, connect: ConnectWindows = demo ? windowsFixture(project.profile.baseUrl) : connectWindows) {
  if (!project.profile.windows) throw new StudioError("invalid", "Choose a profile with a Windows application.");
  const session = await openWindows(project.profile.windows, Math.min(project.profile.runTimeoutMs, 30000), connect, demo);
  const stopped = new AbortController();
  let current: { view: WindowsView; ids: string[] } | undefined;
  let pending: Promise<unknown> | undefined;
  let closing: Promise<unknown> | undefined;

  async function exclusive<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (stopped.signal.aborted || pending) throw new StudioError("invalid", "Wait for the current Windows inspection or reopen Spy.");
    const signal = AbortSignal.any([stopped.signal, AbortSignal.timeout(Math.min(project.profile.runTimeoutMs, 30000))]);
    const work = operation(signal).finally(() => { pending = undefined; });
    pending = work;
    try { return await untilAbort(signal, () => work); }
    catch (error) {
      if (signal.aborted) throw new StudioError("blocked", "Windows inspection ended before the command finished.");
      if (error instanceof StudioError) throw error;
      throw new StudioError("blocked", "The Windows UI tree changed or could not be read. Refresh the inspection.");
    }
  }
  async function scan(signal: AbortSignal) {
    current = undefined;
    const ids: string[] = [];
    const tree = await inspectControls(session.driver, signal, 250, id => ids.push(id));
    signal.throwIfAborted();
    const view = { ...tree, simulated: demo, snapshot: randomUUID() };
    current = { view, ids };
    return view;
  }
  async function selection(snapshot: string, index: number, signal: AbortSignal) {
    const row = current?.view.rows[index];
    if (!current || !Number.isSafeInteger(index) || snapshot !== current.view.snapshot || !row?.locator)
      throw new StudioError("invalid", "Refresh the tree and select a control with a unique locator.");
    const expected = current.ids[index];
    const found = await session.driver.findElements(row.locator.kind === "name" ? "name" : "accessibility id", row.locator.value);
    signal.throwIfAborted();
    if (found.length !== 1 || reference(found[0]) !== expected || !await session.driver.isElementDisplayed(expected))
      throw new StudioError("invalid", "The selected control changed. Refresh the Windows UI tree.");
    signal.throwIfAborted();
    return { locator: row.locator, id: expected, protected: row.protected };
  }
  return {
    inspect: () => exclusive(scan),
    click: (snapshot: string, index: number) => exclusive(async signal => {
      const item = await selection(snapshot, index, signal);
      if (item.protected) throw new StudioError("invalid", "Select an unprotected control for inspection.");
      current = undefined;
      await session.driver.elementClick(item.id);
      signal.throwIfAborted();
      return scan(signal);
    }),
    locator: (snapshot: string, index: number) => exclusive(async signal => (await selection(snapshot, index, signal)).locator),
    close() {
      stopped.abort();
      return closing ??= (async () => { await pending?.catch(() => undefined); await session.close(); })();
    }
  };
}
export async function inspectWindows(project: Project, demo: boolean, connect?: ConnectWindows) {
  const spy = await startWindowsSpy(project, demo, connect);
  try { return await spy.inspect(); } finally { await spy.close(); }
}

