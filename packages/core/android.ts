import { StudioError } from "./model.ts";

export type AndroidTarget = { serverUrl: string; udid: string; appPackage: string; appActivity: string };
export type AndroidObject = { kind: "accessibilityId" | "resourceId"; value: string };

export function parseAndroidTarget(value: unknown): AndroidTarget {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new StudioError("invalid", "Android requires a named Appium target.");
  const target = value as Record<string, unknown>;
  let url: URL;
  try { url = new URL(String(target.serverUrl)); } catch { throw new StudioError("invalid", "Invalid Appium server URL."); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new StudioError("invalid", "Use an HTTP(S) Appium server URL without credentials or query parameters.");
  const { udid, appPackage, appActivity } = target;
  if (typeof udid !== "string" || !udid.trim() || typeof appPackage !== "string" || !/^[\w]+(?:\.[\w]+)+$/.test(appPackage) ||
      typeof appActivity !== "string" || !/^\.?[\w$]+(?:\.[\w$]+)*$/.test(appActivity)) {
    throw new StudioError("invalid", "Provide the test device UDID and an installed Android package and activity.");
  }
  return { serverUrl: url.href, udid, appPackage, appActivity };
}
