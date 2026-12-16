import { pathToFileURL } from "node:url";
import { StudioError } from "../core/model.ts";
import type * as Playwright from "playwright";

export const browserNames = ["chromium", "chrome", "msedge", "firefox", "webkit"] as const;
export type BrowserName = (typeof browserNames)[number];

export async function browserApi(): Promise<typeof Playwright> {
  try {
    const localModule = process.env.STUDIO_PLAYWRIGHT_MODULE;
    return localModule ? await import(pathToFileURL(localModule).href) : await import("playwright");
  } catch {
    throw new StudioError("blocked", "Playwright is unavailable. Install the project dependencies before running browser tests.");
  }
}

export function browserLaunchError(name: BrowserName, cause: unknown) {
  const reason = cause instanceof Error ? cause.message : "";
  if (/socket\(\) failed: Operation not permitted|permission denied|sandbox.*not permitted/i.test(reason))
    return new StudioError("blocked", "The host denied " + name + " permission to start its browser process.");
  if (/executable doesn't exist|distribution .* is not found|ENOENT/i.test(reason))
    return new StudioError("blocked", "The " + name + " browser executable is missing. Install the requested browser for the project.");
  return new StudioError("blocked", "Could not launch " + name + ". Check the browser installation and host permissions.");
}

export async function launchBrowser(name: BrowserName, headless = true) {
  const api = await browserApi();
  try {
    if (name === "chrome" || name === "msedge") return await api.chromium.launch({ channel: name, timeout: 15_000, headless });
    return await api[name].launch({ timeout: 15_000, headless });
  } catch (cause) {
    throw browserLaunchError(name, cause);
  }
}
