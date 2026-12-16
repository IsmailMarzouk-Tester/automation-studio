import { randomUUID } from "node:crypto";
import type { Page } from "playwright";
import type { LocatorSpec, TestObject, WebKeywords } from "../core/model.ts";
import { StudioError } from "../core/model.ts";
import { renderCase } from "../core/test-source.ts";
import { describeElement, observePage } from "./observe.ts";
import type { CaptureEvent } from "./observe.ts";

export type RecordedStep = { name: keyof WebKeywords; args: string[] };
export type CaptureResult = {
  source: string;
  objects: Record<string, TestObject>;
  steps: readonly RecordedStep[];
  requiredSecrets: string[];
  issues: string[];
};

export function renderRecording(steps: readonly RecordedStep[]): string {
  const code = steps.map(step => "  await WebUI." + step.name + "(" + step.args.map(value => JSON.stringify(value)).join(", ") + ");").join("\n");
  return renderCase("recordedTest", code);
}

const accepted = new Set(["click", "fill", "secret", "select", "check", "uncheck", "unsupported"]);
const keyword = { click: "click", fill: "setText", secret: "setEncryptedText", select: "selectOptionByValue", check: "check", uncheck: "uncheck" } as const;

export async function attachRecorder(page: Page, baseUrl: string, initialPath: string) {
  const base = new URL(baseUrl);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.search || base.hash ||
      !initialPath.startsWith("/") || initialPath.startsWith("//") || /[?#\\]/.test(initialPath)) {
    throw new StudioError("invalid", "Recording requires an HTTP(S) profile and a relative path without a query or fragment.");
  }
  const prefix = base.pathname.replace(/\/$/, "");
  const start = new URL("." + initialPath, base.origin + prefix + "/");
  const inScope = (url: URL) => url.origin === base.origin &&
    (!prefix || url.pathname === prefix || url.pathname.startsWith(prefix + "/"));
  if (!inScope(start)) throw new StudioError("invalid", "The initial path leaves the profile.");
  const id = randomUUID().replaceAll("-", "");
  const settings = { binding: "__studioCapture" + id, flush: "__studioFlush" + id, origin: base.origin, prefix };
  const steps: RecordedStep[] = [{ name: "openBrowser", args: [initialPath] }];
  const objects: Record<string, TestObject> = Object.create(null);
  const ids = new Map<string, string>();
  const secrets = new Map<string, string>();
  const issues = new Set<string>();
  let paused = false;
  let stopped = false;

  function objectId(locator: LocatorSpec): string {
    const identity = JSON.stringify([locator.kind, locator.value, locator.kind === "role" ? locator.role : undefined]);
    const existing = ids.get(identity);
    if (existing) return existing;
    const id = "recorded/object-" + (ids.size + 1);
    ids.set(identity, id);
    objects[id] = locator;
    return id;
  }

  await page.exposeBinding(settings.binding, (origin, event: CaptureEvent) => {
    if (paused || stopped || origin.page !== page || origin.frame !== page.mainFrame() ||
        !inScope(new URL(origin.frame.url())) || !event || !accepted.has(event.kind)) return;
    if (event.kind === "unsupported") {
      issues.add(event.issue ?? "An interaction requires a Manual step.");
      return;
    }
    if (!event.locator || typeof event.locator.value !== "string" || !event.locator.value) return;
    const key = objectId(event.locator);
    const args = [key];
    if (event.kind === "secret") {
      if (!secrets.has(key)) secrets.set(key, "STUDIO_RECORDED_SECRET_" + (secrets.size + 1));
      args.push(secrets.get(key)!);
    }
    if (event.kind === "fill" || event.kind === "select") args.push(String(event.value ?? ""));
    const step: RecordedStep = { name: keyword[event.kind], args };
    const last = steps.at(-1);
    if ((event.kind === "fill" || event.kind === "secret") && last?.name === step.name && last.args[0] === key) {
      steps[steps.length - 1] = step;
    } else steps.push(step);
  });

  // esbuild may wrap a function name. Passing source here only sends this owned observer and inert configuration.
  await page.addInitScript({ content: "(" + observePage.toString() + ")(" + JSON.stringify(settings) + ",(" + describeElement.toString() + "));" });
  await page.goto(start.href, { waitUntil: "domcontentloaded" });
  const flush = () => page.evaluate(async key => {
    const wait = (window as unknown as Record<string, unknown>)[key];
    if (typeof wait === "function") await wait();
  }, settings.flush);

  return {
    async pause() { await flush(); paused = true; },
    resume() { if (!stopped) paused = false; },
    async verifyValue(locator: LocatorSpec, expected: string) {
      if (stopped) throw new StudioError("invalid", "The recording is stopped.");
      await flush();
      const key = objectId(locator);
      if (secrets.has(key)) throw new StudioError("invalid", "A recorded secret cannot be used as a literal verification.");
      steps.push({ name: "verifyValue", args: [key, expected] });
    },
    async stop(): Promise<CaptureResult> {
      if (!page.isClosed()) {
        try { await flush(); } catch (cause) { if (!page.isClosed()) throw cause; }
      }
      stopped = true;
      const missingCheck = !steps.some(step => step.name.startsWith("verify"));
      if (missingCheck) issues.add("Add a verification before running the recorded test.");
      return {
        source: renderRecording(steps),
        objects: { ...objects },
        steps: steps.map(step => ({ name: step.name, args: [...step.args] })),
        requiredSecrets: [...secrets.values()],
        issues: [...issues]
      };
    }
  };
}
