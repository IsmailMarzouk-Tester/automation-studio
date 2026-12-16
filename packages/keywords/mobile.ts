import { setTimeout as delay } from "node:timers/promises";
import { StudioError } from "../core/model.ts";
import type { Mobile, Project, Step } from "../core/model.ts";
import { connectAndroid, findVisible } from "../engine-mobile/android.ts";
import type { AndroidSession, ConnectAndroid } from "../engine-mobile/android.ts";
import type { RecordStep } from "./steps.ts";
import { untilAbort } from "../runner/listeners.ts";

const occupied = new Set<string>();
const textMismatch = () => new StudioError("failed", "The Android text differed from the expected value.");

export function makeMobile(project: Project, step: RecordStep, signal: AbortSignal, connect: ConnectAndroid = connectAndroid) {
  let session: Promise<AndroidSession> | undefined;
  let pending: Promise<unknown> | undefined;
  let lease: string | undefined;
  let closed = false;
  let active = false;
  const timeout = project.profile.timeoutMs;
  function start() {
    if (session) return session;
    const target = project.profile.android;
    if (!target) throw new StudioError("invalid", "Choose a profile with an Android target.");
    // Demo fixtures have their own state. One physical device can serve one attempt in this process.
    if (connect === connectAndroid) {
      const key = target.serverUrl + "|" + target.udid;
      if (occupied.has(key)) throw new StudioError("blocked", "The selected Android device is already in use by this runner.");
      occupied.add(key);
      lease = key;
    }
    session = connect(target, Math.min(project.profile.runTimeoutMs, 30000));
    return session;
  }
  function execute(name: keyof Mobile, target: string | undefined,
    operation: (driver: AndroidSession, id: string, row: Step, deadline: number, activeSignal: AbortSignal) => Promise<unknown>) {
    return step("mobile." + name as `mobile.${keyof Mobile}`, async row => {
      if (closed || active || pending) throw new StudioError("invalid", "Await each Android step before starting another.");
      const spec = target === undefined ? undefined : project.mobileObjects?.[target];
      if (name !== "back" && !spec) throw new StudioError("invalid", "Unknown Android test object: " + target);
      active = true;
      try {
        const driver = await start();
        signal.throwIfAborted();
        if (closed) throw new StudioError("cancelled", "Android session closed.");
        const deadline = performance.now() + timeout;
        const timed = AbortSignal.timeout(timeout);
        const combined = AbortSignal.any([signal, timed]);
        const work = async () => {
          const id = spec ? await findVisible(driver, spec, deadline, combined) : "";
          combined.throwIfAborted();
          await operation(driver, id, row, deadline, combined);
        };
        const command = work().finally(() => { pending = undefined; });
        pending = command;
        try { await untilAbort(combined, () => command); }
        catch (error) {
          signal.throwIfAborted();
          if (timed.aborted) {
            if (name === "verifyText" && row.actual !== undefined && row.actual !== row.expected) throw textMismatch();
            throw new StudioError("failed", "The Android step exceeded the configured timeout.");
          }
          if (error instanceof StudioError) throw error;
          throw new StudioError("failed", "The Android driver could not complete " + name + ".");
        }
      } finally { active = false; }
    }, target);
  }
  const mobile: Mobile = {
    tap: target => execute("tap", target, (driver, id) => driver.elementClick(id)),
    setText: (target, value) => execute("setText", target, async (driver, id, _row, _end, activeSignal) => {
      await driver.elementClear(id);
      activeSignal.throwIfAborted();
      await driver.elementSendKeys(id, value);
    }),
    back: () => execute("back", undefined, driver => driver.back()),
    verifyVisible: target => execute("verifyVisible", target, async () => {}),
    verifyText: (target, value) => execute("verifyText", target, async (driver, id, row, deadline, activeSignal) => {
      row.expected = value;
      do {
        activeSignal.throwIfAborted();
        const observed = await driver.getElementText(id);
        activeSignal.throwIfAborted();
        row.actual = observed;
        if (row.actual === value) return;
        const remaining = deadline - performance.now();
        if (remaining > 1) await delay(Math.min(80, remaining - 1), undefined, { signal: activeSignal });
      } while (performance.now() + 1 < deadline);
      throw textMismatch();
    })
  };
  return { mobile, async close() {
    closed = true;
    try {
      const driver = await session?.catch(() => undefined);
      await pending?.catch(() => undefined);
      if (driver) await driver.deleteSession();
    } finally { if (lease) occupied.delete(lease); }
  } };
}
