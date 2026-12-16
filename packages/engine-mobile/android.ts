import type { AndroidObject, AndroidTarget } from "../core/android.ts";
import { StudioError } from "../core/model.ts";

export const elementKey = "element-6066-11e4-a52e-4f735466cecf";
export interface AndroidSession {
  findElements(using: "accessibility id" | "id" | "xpath", value: string): Promise<Record<string, unknown>[]>;
  getElementAttribute(id: string, name: string): Promise<string | null>;
  isElementDisplayed(id: string): Promise<boolean>;
  elementClick(id: string): Promise<unknown>;
  elementClear(id: string): Promise<unknown>;
  elementSendKeys(id: string, text: string): Promise<unknown>;
  getElementText(id: string): Promise<string>;
  back(): Promise<unknown>;
  deleteSession(): Promise<unknown>;
}
export type ConnectAndroid = (target: AndroidTarget, timeoutMs: number) => Promise<AndroidSession>;

export function androidOptions(target: AndroidTarget, timeoutMs: number) {
  const url = new URL(target.serverUrl);
  return {
    hostname: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port || (url.protocol === "https:" ? 443 : 80)),
    protocol: url.protocol === "https:" ? "https" as const : "http" as const, path: url.pathname, logLevel: "silent" as const,
    connectionRetryTimeout: timeoutMs, connectionRetryCount: 0,
    capabilities: { platformName: "Android", "appium:automationName": "UiAutomator2", "appium:udid": target.udid,
      "appium:appPackage": target.appPackage, "appium:appActivity": target.appActivity, "appium:noReset": true,
      "appium:forceAppLaunch": true, "appium:shouldTerminateApp": true }
  };
}
export const connectAndroid: ConnectAndroid = async (target, timeoutMs) => {
  if (target.udid === "studio-fixture-android") throw new StudioError("blocked", "This is the simulated Android target. Use the Android sample or --demo, or select a configured device profile.");
  let driver;
  try { driver = await import("webdriverio"); }
  catch { throw new StudioError("blocked", "WebdriverIO is unavailable. Install the workspace dependencies for Android tests."); }
  try { return await driver.remote(androidOptions(target, timeoutMs)) as unknown as AndroidSession; }
  catch { throw new StudioError("blocked", "Could not start the configured Appium session. Check the server, UiAutomator2 driver, device and installed test app."); }
};

export async function findVisible(driver: AndroidSession, spec: AndroidObject, deadline: number, signal: AbortSignal) {
  const { setTimeout: delay } = await import("node:timers/promises");
  do {
    signal.throwIfAborted();
    const elements = await driver.findElements(spec.kind === "accessibilityId" ? "accessibility id" : "id", spec.value);
    signal.throwIfAborted();
    if (elements.length > 1) throw new StudioError("failed", "The Android locator matched multiple elements.");
    if (elements.length) {
      const id = elements[0][elementKey];
      if (typeof id !== "string") throw new StudioError("blocked", "The Appium driver returned an invalid element reference.");
      if (await driver.isElementDisplayed(id)) return id;
    }
    const remaining = deadline - performance.now();
    if (remaining > 0) await delay(Math.min(80, remaining), undefined, { signal });
  } while (performance.now() < deadline);
  throw new StudioError("failed", "Timed out waiting for the Android element to become visible.");
}
