import { setTimeout as delay } from "node:timers/promises";
import { StudioError } from "../core/model.ts";
import type { WindowsObject, WindowsTarget } from "../core/windows.ts";

export type Reference = Record<string, unknown>;
export interface WindowsSession {
  findElements(using: "accessibility id" | "name" | "xpath", value: string): Promise<Reference[]>;
  findElementsFromElement(id: string, using: "xpath", value: string): Promise<Reference[]>;
  getElementAttribute(id: string, key: string): Promise<string | null>;
  getElementTagName(id: string): Promise<string>;
  getElementText(id: string): Promise<string>;
  isElementDisplayed(id: string): Promise<boolean>;
  elementClick(id: string): Promise<unknown>;
  elementClear(id: string): Promise<unknown>;
  elementSendKeys(id: string, text: string): Promise<unknown>;
  deleteSession(): Promise<unknown>;
}
export type ConnectWindows = (target: WindowsTarget, timeout: number) => Promise<WindowsSession>;
export const sampleApp = "Studio.Settings.Fixture";
export function windowsOptions(target: WindowsTarget, timeout: number) {
  const url = new URL(target.serverUrl);
  return { protocol: url.protocol === "https:" ? "https" as const : "http" as const, hostname: url.hostname.replace(/^\[|\]$/g, ""),
    port: Number(url.port || (url.protocol === "https:" ? 443 : 80)), path: url.pathname, logLevel: "silent" as const,
    connectionRetryCount: 0, connectionRetryTimeout: timeout,
    capabilities: { platformName: "Windows", "appium:automationName": "Windows", "appium:app": target.app } };
}
const occupied = new Set<string>();
export const connectWindows: ConnectWindows = async (target, timeout) => {
  if (target.app === sampleApp) throw new StudioError("blocked", "The sample Windows target requires demo mode. Select an installed app for real playback.");
  try {
    const { remote } = await import("webdriverio").catch(() => { throw new StudioError("blocked", "Install the workspace WebdriverIO dependency to run Windows tests."); });
    return await remote(windowsOptions(target, timeout)) as unknown as WindowsSession;
  } catch (cause) {
    if (cause instanceof StudioError) throw cause;
    throw new StudioError("blocked", "Could not open the selected Windows app. Check Appium, the Windows driver, and the application ID.");
  }
};
export async function openWindows(target: WindowsTarget, timeout: number, connect: ConnectWindows, isolated: boolean) {
  const key = new URL(target.serverUrl).origin;
  if (!isolated && occupied.has(key)) throw new StudioError("blocked", "This runner is already using the desktop at the selected server.");
  if (!isolated) occupied.add(key);
  try {
    const driver = await connect(target, timeout);
    let closing: Promise<unknown> | undefined;
    return { driver, close() {
      return closing ??= Promise.resolve().then(() => driver.deleteSession()).finally(() => { if (!isolated) occupied.delete(key); });
    } };
  } catch (error) { if (!isolated) occupied.delete(key); throw error; }
}

export function reference(item: Reference): string {
  const id = item?.["element-6066-11e4-a52e-4f735466cecf"] ?? item?.ELEMENT;
  if (typeof id !== "string" || !id) throw new StudioError("blocked", "The Windows driver returned an invalid element reference.");
  return id;
}
export async function visible(driver: WindowsSession, spec: WindowsObject, signal: AbortSignal) {
  while (true) {
    signal.throwIfAborted();
    const found = await driver.findElements(spec.kind === "automationId" ? "accessibility id" : "name", spec.value);
    if (found.length > 1) throw new StudioError("failed", "The Windows locator matched multiple controls.");
    if (found.length) {
      const id = reference(found[0]);
      if (await driver.isElementDisplayed(id)) { signal.throwIfAborted(); return id; }
    }
    await delay(60, undefined, { signal });
  }
}

