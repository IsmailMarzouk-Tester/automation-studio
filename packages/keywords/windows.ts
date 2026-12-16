import { setTimeout as delay } from "node:timers/promises";
import { StudioError } from "../core/model.ts";
import type { Project, Step, Windows } from "../core/model.ts";
import { connectWindows, openWindows, visible } from "../engine-desktop/windows.ts";
import type { ConnectWindows, WindowsSession } from "../engine-desktop/windows.ts";
import { untilAbort } from "../runner/listeners.ts";
import type { RecordStep } from "./steps.ts";

export function makeWindows(project: Project, record: RecordStep, signal: AbortSignal, connect: ConnectWindows = connectWindows) {
  let opening: ReturnType<typeof openWindows> | undefined;
  let pending: Promise<void> | undefined;
  let draining: Promise<unknown> | undefined;
  let closed = false;
  function step(action: keyof Windows, target: string, work: (driver: WindowsSession, id: string, row: Step, active: AbortSignal) => Promise<unknown>) {
    return record(`windows.${action}`, async row => {
      const spec = project.windowsObjects?.[target];
      const app = project.profile.windows;
      if (!spec || !app) throw new StudioError("invalid", "Select a configured Windows profile and Windows test object.");
      if (closed || pending || draining) throw new StudioError("invalid", "Await the current Windows command before starting another.");
      signal.throwIfAborted();
      opening ??= openWindows(app, Math.min(30000, project.profile.runTimeoutMs), connect, connect !== connectWindows);
      const driver = opening;
      const command = (async () => {
        const { driver: session } = await driver;
        signal.throwIfAborted();
        if (closed) throw new StudioError("cancelled", "Windows session closed.");
        const timeout = AbortSignal.timeout(project.profile.timeoutMs);
        const active = AbortSignal.any([signal, timeout]);
        const operation = async () => {
          const id = await visible(session, spec, active);
          active.throwIfAborted();
          await work(session, id, row, active);
        };
        const inflight = operation().finally(() => { draining = undefined; });
        draining = inflight;
        try { await untilAbort(active, () => inflight); }
        catch (error) {
          signal.throwIfAborted();
          if (timeout.aborted) throw new StudioError("failed", row.actual !== undefined ? "The Windows text differed from the expected value." : "Timed out waiting for the Windows control.");
          if (error instanceof StudioError) throw error;
          throw new StudioError("failed", "The Windows driver could not complete " + action + ".");
        }
      })();
      pending = command;
      try { await command; } finally { pending = undefined; }
    }, target);
  }
  const windows: Windows = {
    click: target => step("click", target, (driver, id) => driver.elementClick(id)),
    setText: (target, text) => step("setText", target, async (driver, id, _row, active) => {
      await driver.elementClear(id);
      active.throwIfAborted();
      await driver.elementSendKeys(id, text);
    }),
    verifyVisible: target => step("verifyVisible", target, async () => {}),
    verifyText: (target, text) => step("verifyText", target, async (driver, id, row, active) => {
      row.expected = text;
      while (true) {
        const value = await driver.getElementText(id);
        active.throwIfAborted();
        row.actual = value;
        if (value === text) return;
        await delay(60, undefined, { signal: active });
      }
    })
  };
  return { windows, async close() {
    closed = true;
    const driver = await opening?.catch(() => undefined);
    await pending?.catch(() => undefined);
    await draining?.catch(() => undefined);
    await driver?.close();
  } };
}

