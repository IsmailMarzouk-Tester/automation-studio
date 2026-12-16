import { randomUUID } from "node:crypto";
import type { Page } from "playwright";
import type { LocatorSpec } from "../core/model.ts";
import { StudioError } from "../core/model.ts";
import { describeElement } from "./observe.ts";

type Pick = { kind: "selected"; locator: LocatorSpec } | { kind: "cancelled" | "expired" | "unresolved" };

function installSpy(key: string, timeout: number, describe: typeof describeElement) {
  const highlight = document.createElement("div");
  Object.assign(highlight.style, {
    position: "fixed", pointerEvents: "none", zIndex: "2147483647", display: "none",
    outline: "2px solid #25ba86", background: "#25ba8622"
  });
  highlight.setAttribute("aria-hidden", "true");
  document.documentElement.append(highlight);
  const state = window as unknown as Record<string, unknown>;
  const events = new AbortController();
  let resolvePick!: (outcome: Pick) => void;
  const chosen = new Promise<Pick>(resolve => { resolvePick = resolve; });
  const finish = (outcome: Pick) => {
    if (events.signal.aborted) return;
    events.abort();
    clearTimeout(deadline);
    highlight.remove();
    resolvePick(outcome);
  };
  const deadline = setTimeout(() => finish({ kind: "expired" }), timeout);
  state[key] = { chosen, cancel: () => finish({ kind: "cancelled" }) };

  window.addEventListener("pointermove", event => {
    if (!(event.target instanceof Element)) return;
    const { left, top, width, height } = event.target.getBoundingClientRect();
    Object.assign(highlight.style, {
      display: "block", left: left + "px", top: top + "px", width: width + "px", height: height + "px"
    });
  }, { capture: true, signal: events.signal });

  window.addEventListener("click", event => {
    if (!event.isTrusted || event.button !== 0 || !(event.target instanceof Element)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    let element: Element | null = event.target;
    while (element) {
      const locator = describe(element);
      if (locator) return finish({ kind: "selected", locator });
      if (element.matches("button,input,select,textarea,a,[role]")) break;
      element = element.parentElement;
    }
    finish({ kind: "unresolved" });
  }, { capture: true, signal: events.signal });

  window.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    finish({ kind: "cancelled" });
  }, { capture: true, signal: events.signal });
}

export async function beginObjectSpy(page: Page, baseUrl: string, timeoutMs = 20_000) {
  const base = new URL(baseUrl);
  const address = new URL(page.url());
  const prefix = base.pathname.replace(/\/$/, "");
  if (!["http:", "https:"].includes(address.protocol) || address.origin !== base.origin ||
      (prefix && address.pathname !== prefix && !address.pathname.startsWith(prefix + "/"))) {
    throw new StudioError("invalid", "Open a page inside the selected profile before picking an object.");
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) {
    throw new StudioError("invalid", "Object Spy timeout must be from 100 to 60000 ms.");
  }

  const key = "__studioSpy" + randomUUID().replaceAll("-", "");
  await page.evaluate("(" + installSpy.toString() + ")(" + JSON.stringify(key) + "," + timeoutMs +
    ",(" + describeElement.toString() + "));");
  return {
    async cancel() {
      await page.evaluate(name => {
        const spy = (window as unknown as Record<string, { cancel(): void }>)[name];
        spy?.cancel();
      }, key);
    },
    async result(): Promise<LocatorSpec | null> {
      const picked = await page.evaluate(async name => {
        const state = window as unknown as Record<string, { chosen: Promise<Pick> }>;
        const spy = state[name];
        if (!spy) return null;
        try { return await spy.chosen; }
        finally { delete state[name]; }
      }, key);
      if (picked?.kind === "selected") return picked.locator;
      if (picked?.kind === "unresolved") throw new StudioError("invalid", "The selected element has no unique supported locator.");
      return null;
    }
  };
}
