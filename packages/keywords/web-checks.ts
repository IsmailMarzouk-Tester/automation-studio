import type { Locator, Page } from "playwright";
import type { Step } from "../core/model.ts";
import { StudioError } from "../core/model.ts";
import type { WebChecks } from "../core/test-api.d.ts";
import { profileUrl } from "../engine-web/profile-url.ts";

type Action = keyof WebChecks;
type Services = {
  step<T>(action: Action, run: (row: Step) => Promise<T>): Promise<T>;
  elementStep<T>(action: Action, target: string, run: (locator: Locator, timeout: number, row: Step) => Promise<T>, allowMissing?: boolean): Promise<T>;
  assertValue(expected: string, row: Step, read: (timeout: number) => Promise<string | null>, budget?: number,
    matches?: (value: string | null) => boolean): Promise<void>;
  until<T>(read: (remaining: number) => Promise<T>, matches: (value: T) => boolean): Promise<T>;
  page(): Page;
  setActivePage(next: Page | undefined, description: string): void;
  baseUrl: string;
};

function expectedCount(count: number) {
  if (!Number.isSafeInteger(count) || count < 0) throw new StudioError("invalid", "Enter a non-negative whole number for the expected count.");
  return String(count);
}

async function options(locator: Locator, timeout: number) {
  const values = await locator.evaluate(element => element.localName === "select" && "options" in element
    ? Array.from((element as HTMLSelectElement).options, option => ({ label: option.label, value: option.value, selected: option.selected }))
    : null, undefined, { timeout });
  if (!values) throw new StudioError("invalid", "Choose a native HTML select control for an option check.");
  return values;
}

async function css(locator: Locator, property: string, timeout: number) {
  if (typeof property !== "string" || !/^(?:--|-)?[a-zA-Z_][a-zA-Z0-9_-]*$/.test(property))
    throw new StudioError("invalid", "Enter a CSS property name such as background-color.");
  const value = await locator.evaluate((element, key) => element.ownerDocument.defaultView?.getComputedStyle(element).getPropertyValue(key), property, { timeout });
  if (!value) throw new StudioError("invalid", "The selected CSS property has no computed value.");
  return value;
}

function fragment(text: string, included: boolean) {
  if (typeof text !== "string" || !text) throw new StudioError("invalid", "Enter a non-empty text fragment.");
  return { expected: (included ? "Contains " : "Does not contain ") + JSON.stringify(text),
    matches: (value: string | null) => value !== null && value.includes(text) === included };
}

export function createWebChecks({ step, elementStep, assertValue, until, page, setActivePage, baseUrl }: Services): WebChecks {
  function optionCheck(action: Extract<Action, `verifyOption${string}By${"Label" | "Value"}`>, target: string, expected: string) {
    const field = action.endsWith("ByLabel") ? "label" : "value";
    const selection = action.includes("Selected");
    const positive = !action.includes("Not");
    const state = selection ? (positive ? "selected" : "not selected") : (positive ? "present" : "absent");
    const description = field + " " + JSON.stringify(expected) + " ";
    return elementStep(action, target, (locator, budget, row) => assertValue(description + state, row, async timeout => {
      const matches = (await options(locator, timeout)).filter(option => option[field] === expected);
      if (!matches.length) return description + "absent";
      if (!selection) return description + "present";
      if (matches.length > 1) return description + "ambiguous (" + matches.length + " matches)";
      return description + (matches[0].selected ? "selected" : "not selected");
    }, budget));
  }
  function checkFocus(action: "verifyElementFocused" | "verifyElementNotFocused", target: string) {
    return elementStep(action, target, (locator, budget, row) => assertValue(String(action === "verifyElementFocused"), row, async timeout =>
      String(await locator.evaluate(element => element.matches(":focus"), undefined, { timeout })), budget));
  }
  function checkValue(action: "verifyValueContains" | "verifyValueNotContains", target: string, part: string) {
    return elementStep(action, target, (locator, budget, row) => {
      const check = fragment(part, action === "verifyValueContains");
      return assertValue(check.expected, row, timeout => locator.inputValue({ timeout }), budget, check.matches);
    });
  }
  function checkPage(action: "verifyTitleContains" | "verifyTitleNotContains" | "verifyUrlContains" | "verifyUrlNotContains", part: string) {
    return step(action, row => {
      const check = fragment(part, !action.includes("Not"));
      return assertValue(check.expected, row, async () => action.includes("Title") ? page().title() : page().url(), undefined, check.matches);
    });
  }
  function windowIndex() {
    const index = page().context().pages().indexOf(page());
    if (index < 0 || page().isClosed()) throw new StudioError("failed", "The selected window has closed.");
    return index;
  }
  const viewport = () => page().evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));

  return {
    getOptionCount: target => elementStep("getOptionCount", target, async (locator, timeout) => (await options(locator, timeout)).length),
    getSelectedOptionCount: target => elementStep("getSelectedOptionCount", target, async (locator, timeout) =>
      (await options(locator, timeout)).filter(option => option.selected).length),
    getSelectedOptionLabels: target => elementStep("getSelectedOptionLabels", target, async (locator, timeout) =>
      (await options(locator, timeout)).filter(option => option.selected).map(option => option.label)),
    getSelectedOptionValues: target => elementStep("getSelectedOptionValues", target, async (locator, timeout) =>
      (await options(locator, timeout)).filter(option => option.selected).map(option => option.value)),
    verifyOptionCount: (target, count) => elementStep("verifyOptionCount", target, (locator, budget, row) =>
      assertValue(expectedCount(count), row, async timeout => String((await options(locator, timeout)).length), budget)),
    verifySelectedOptionCount: (target, count) => elementStep("verifySelectedOptionCount", target, (locator, budget, row) =>
      assertValue(expectedCount(count), row, async timeout => String((await options(locator, timeout)).filter(option => option.selected).length), budget)),
    verifyOptionPresentByLabel: (target, text) => optionCheck("verifyOptionPresentByLabel", target, text),
    verifyOptionPresentByValue: (target, text) => optionCheck("verifyOptionPresentByValue", target, text),
    verifyOptionNotPresentByLabel: (target, text) => optionCheck("verifyOptionNotPresentByLabel", target, text),
    verifyOptionNotPresentByValue: (target, text) => optionCheck("verifyOptionNotPresentByValue", target, text),
    verifyOptionSelectedByLabel: (target, text) => optionCheck("verifyOptionSelectedByLabel", target, text),
    verifyOptionSelectedByValue: (target, text) => optionCheck("verifyOptionSelectedByValue", target, text),
    verifyOptionNotSelectedByLabel: (target, text) => optionCheck("verifyOptionNotSelectedByLabel", target, text),
    verifyOptionNotSelectedByValue: (target, text) => optionCheck("verifyOptionNotSelectedByValue", target, text),
    getElementCount: target => elementStep("getElementCount", target, locator => locator.count(), true),
    verifyElementCount: (target, count) => elementStep("verifyElementCount", target, (locator, budget, row) =>
      assertValue(expectedCount(count), row, async () => String(await locator.count()), budget), true),
    getTagName: target => elementStep("getTagName", target, (locator, timeout) => locator.evaluate(node => node.localName, undefined, { timeout })),
    verifyTagName: (target, tag) => elementStep("verifyTagName", target, (locator, budget, row) => {
      if (!/^[a-zA-Z][a-zA-Z0-9-]*$/.test(tag)) throw new StudioError("invalid", "Enter an HTML tag name without angle brackets.");
      return assertValue(tag.toLowerCase(), row, timeout => locator.evaluate(node => node.localName.toLowerCase(), undefined, { timeout }), budget);
    }),
    getCssValue: (target, property) => elementStep("getCssValue", target, (locator, timeout) => css(locator, property, timeout)),
    verifyCssValue: (target, property, value) => elementStep("verifyCssValue", target, (locator, budget, row) =>
      assertValue(value, row, timeout => css(locator, property, timeout), budget)),
    verifyElementFocused: target => checkFocus("verifyElementFocused", target),
    verifyElementNotFocused: target => checkFocus("verifyElementNotFocused", target),
    blur: target => elementStep("blur", target, (locator, timeout) => locator.blur({ timeout })),
    clearUpload: target => elementStep("clearUpload", target, (locator, timeout) => locator.setInputFiles([], { timeout })),
    verifyValueContains: (target, part) => checkValue("verifyValueContains", target, part),
    verifyValueNotContains: (target, part) => checkValue("verifyValueNotContains", target, part),
    getElementWidth: target => elementStep("getElementWidth", target, (locator, timeout) =>
      locator.evaluate(node => node.getBoundingClientRect().width, undefined, { timeout })),
    getElementHeight: target => elementStep("getElementHeight", target, (locator, timeout) =>
      locator.evaluate(node => node.getBoundingClientRect().height, undefined, { timeout })),
    getWindowCount: () => step("getWindowCount", async () => page().context().pages().length),
    verifyWindowCount: count => step("verifyWindowCount", row =>
      assertValue(expectedCount(count), row, async () => String(page().context().pages().length))),
    getWindowIndex: () => step("getWindowIndex", async () => windowIndex()),
    switchToWindowUrl: path => step("switchToWindowUrl", async () => {
      const url = profileUrl(baseUrl, path);
      const matches = await until(async () => page().context().pages().filter(candidate => candidate.url() === url), list => list.length > 0);
      if (matches.length > 1) throw new StudioError("failed", "Multiple open windows share the requested URL.");
      setActivePage(matches[0], "the requested URL");
    }),
    closeWindow: () => step("closeWindow", async () => {
      const context = page().context();
      const index = windowIndex();
      if (context.pages().length < 2) throw new StudioError("invalid", "Use closeBrowser to close the last window.");
      await page().close();
      const pages = context.pages();
      setActivePage(pages[Math.max(0, Math.min(index - 1, pages.length - 1))], "a remaining window");
    }),
    getViewportWidth: () => step("getViewportWidth", async () => (await viewport()).width),
    getViewportHeight: () => step("getViewportHeight", async () => (await viewport()).height),
    verifyViewportSize: (width, height) => step("verifyViewportSize", row => {
      if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)) throw new StudioError("invalid", "Enter positive whole viewport dimensions.");
      return assertValue(width + " × " + height, row, async () => {
        const size = await viewport();
        return size.width + " × " + size.height;
      });
    }),
    verifyTitleContains: part => checkPage("verifyTitleContains", part),
    verifyTitleNotContains: part => checkPage("verifyTitleNotContains", part),
    verifyUrlContains: part => checkPage("verifyUrlContains", part),
    verifyUrlNotContains: part => checkPage("verifyUrlNotContains", part)
  };
}
