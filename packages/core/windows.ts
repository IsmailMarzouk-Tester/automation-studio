import { StudioError } from "./model.ts";

export type WindowsTarget = { serverUrl: string; app: string };
export type WindowsObject = { kind: "automationId" | "name"; value: string };

export function parseWindowsTarget(value: unknown): WindowsTarget {
  if (!value || typeof value !== "object") throw new StudioError("invalid", "Choose a Windows application and Appium server.");
  const { serverUrl, app } = value as Record<string, unknown>;
  let url: URL;
  try { url = new URL(String(serverUrl)); } catch { throw new StudioError("invalid", "Invalid Windows Appium server URL."); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash || url.search)
    throw new StudioError("invalid", "Use an HTTP(S) Appium URL without credentials, query or fragment.");
  if (typeof app !== "string" || !app.trim() || app !== app.trim() || app.toLowerCase() === "root" || /[\r\n\0]/.test(app))
    throw new StudioError("invalid", "Select an individual Windows application by path or application ID.");
  return { serverUrl: url.href, app };
}

