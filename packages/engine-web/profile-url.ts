import { StudioError } from "../core/model.ts";

export function profileUrl(baseUrl: string, path: string): string {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    throw new StudioError("invalid", "Use a path relative to the selected profile.");
  }
  const url = new URL("." + path, baseUrl + "/");
  if (!url.href.startsWith(baseUrl + "/")) throw new StudioError("invalid", "Path leaves the profile base URL.");
  return url.href;
}
