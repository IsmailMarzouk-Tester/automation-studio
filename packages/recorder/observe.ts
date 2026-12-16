import type { LocatorSpec } from "../core/model.ts";

export type CaptureEvent = {
  kind: "fill" | "secret" | "click" | "select" | "check" | "uncheck" | "unsupported";
  locator?: LocatorSpec;
  value?: string;
  issue?: string;
};

export function describeElement(element: Element): LocatorSpec | undefined {
  const clean = (input: string) => input.trim().replace(/\s+/g, " ");
  const named = (element: Element) => clean(element.getAttribute("aria-label") || element.textContent || "");
  const testId = element.getAttribute("data-testid");
  if (testId) {
    const selector = '[data-testid="' + CSS.escape(testId) + '"]';
    if (document.querySelectorAll(selector).length === 1) return { kind: "testId", value: testId };
  }
  if (element.id && document.querySelectorAll("#" + CSS.escape(element.id)).length === 1) {
    return { kind: "css", value: "#" + CSS.escape(element.id) };
  }
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
    const fields = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input,textarea,select")];
    const label = clean(element.getAttribute("aria-label") || [...(element.labels ?? [])].map(item => item.textContent).join(" "));
    const matches = fields.filter(field => clean(field.getAttribute("aria-label") || [...(field.labels ?? [])].map(item => item.textContent).join(" ")) === label);
    if (label && matches.length === 1) return { kind: "label", value: label };
  }
  if (element instanceof HTMLButtonElement || element instanceof HTMLAnchorElement) {
    const tag = element instanceof HTMLButtonElement ? "button" : "a[href]";
    const name = named(element);
    const matches = [...document.querySelectorAll(tag)].filter(candidate => named(candidate) === name);
    if (name && matches.length === 1) return { kind: "role", role: tag === "button" ? "button" : "link", value: name };
  }
}

export function observePage(settings: { binding: string; flush: string; origin: string; prefix: string },
    describe: typeof describeElement) {
  if (location.origin !== settings.origin || (settings.prefix &&
      location.pathname !== settings.prefix && !location.pathname.startsWith(settings.prefix + "/"))) return;

  const bindings = window as unknown as Record<string, unknown>;
  const send = bindings[settings.binding] as (event: CaptureEvent) => Promise<void>;
  if (typeof send !== "function") return;
  const pending = new Set<Promise<void>>();
  bindings[settings.flush] = () => Promise.all([...pending]);
  const publish = (event: CaptureEvent) => {
    const task = send(event).catch(() => undefined);
    pending.add(task);
    void task.finally(() => pending.delete(task));
  };

  function capture(element: Element, kind: CaptureEvent["kind"], value?: string) {
    const locator = describe(element);
    if (!locator) {
      publish({ kind: "unsupported", issue: "An interaction did not have a unique locator." });
      return;
    }
    publish(value === undefined ? { kind, locator } : { kind, locator, value });
  }

  function sensitive(field: HTMLInputElement | HTMLTextAreaElement) {
    const autocomplete = field.getAttribute("autocomplete") ?? "";
    const hint = [field.name, field.id, field.getAttribute("aria-label"), field.placeholder, field.title,
      ...(field.labels ? [...field.labels].map(label => label.textContent) : [])].join(" ");
    return (field instanceof HTMLInputElement && field.type === "password") ||
      /(?:password|one-time-code|cc-|(?:^| )off(?: |$))/i.test(autocomplete) ||
      /(?:pass(?:word|code)|secret|token|otp|card.?number|api.?key)/i.test(hint);
  }

  document.addEventListener("input", event => {
    if (!event.isTrusted) return;
    const field = event.target;
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
    if (field instanceof HTMLInputElement && !["text", "email", "search", "tel", "url", "number", "password"].includes(field.type)) return;
    if (sensitive(field)) capture(field, "secret");
    else capture(field, "fill", field.value);
  }, true);

  document.addEventListener("change", event => {
    if (!event.isTrusted) return;
    const field = event.target;
    if (field instanceof HTMLSelectElement) {
      if (field.multiple) publish({ kind: "unsupported", issue: "Multiple selection requires a Manual step." });
      else capture(field, "select", field.value);
    }
    if (field instanceof HTMLInputElement && ["checkbox", "radio"].includes(field.type)) {
      capture(field, field.checked ? "check" : "uncheck");
    }
    if (field instanceof HTMLInputElement && field.type === "file") {
      publish({ kind: "unsupported", issue: "File uploads require a project-local path entered in Manual view." });
    }
  }, true);

  document.addEventListener("click", event => {
    if (!event.isTrusted || event.button !== 0 || !(event.target instanceof Element)) return;
    const target = event.target.closest('button, a[href], [role="button"], input[type="submit"], input[type="button"]');
    if (!target) return;
    if (target instanceof HTMLAnchorElement) {
      const url = new URL(target.href);
      if (url.origin !== settings.origin ||
          (settings.prefix && url.pathname !== settings.prefix && !url.pathname.startsWith(settings.prefix + "/")) ||
          (target.target && target.target !== "_self")) {
        publish({ kind: "unsupported", issue: "A link left the recorded page or opened a new window." });
        return;
      }
    }
    capture(target, "click");
  }, true);
}
