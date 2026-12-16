import { performance } from "node:perf_hooks";
import { lstat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { StudioError } from "../core/model.ts";
import type { Mobile, Windows, Profile, Project, Step, TestContext, WebKeywords, WS } from "../core/model.ts";
import type { FrameLocator, Locator, Page } from "playwright";
import type { RecordStep } from "./steps.ts";
import { profileUrl } from "../engine-web/profile-url.ts";
import { resolveWebLocator } from "./locators.ts";
import { createWebChecks } from "./web-checks.ts";

export function makeWebUI(openPage: () => Promise<Page>, ws: WS, mobile: Mobile, windows: Windows, project: Project, record: RecordStep, secrets: Set<string>, signal: AbortSignal, cases: {
  call(web: TestContext, id: string, inputs?: Profile["variables"] | string): Promise<void>;
  callKeyword(web: TestContext, id: string, inputs?: Profile["variables"] | string): Promise<void>;
  variables?(): Profile["variables"];
}, captureScreenshot: (page: Page, row: Step, timeout: number, secrets: Set<string>) => Promise<void>): TestContext {
  const timeout = project.profile.timeoutMs;
  const navigationTimeout = project.profile.navigationTimeoutMs ?? timeout;
  const navigationOptions = { waitUntil: "domcontentloaded", timeout: navigationTimeout } as const;
  let page: Page;
  let frame: FrameLocator | undefined;
  const cancelIfNeeded = () => signal.throwIfAborted();
  function step<T>(action: keyof WebKeywords, run: (row: Step) => Promise<T>, target?: string): Promise<T> {
    return record(action, async row => {
      if (!page && action !== "callTestCase" && action !== "callKeyword") page = await openPage();
      signal.throwIfAborted();
      return run(row);
    }, target);
  }

  async function useElement<T>(target: string, row: Step,
    run: (locator: Locator, remaining: number, row: Step) => Promise<T>, mayBeMissing = false): Promise<T> {
    const object = project.objects[target];
    if (!object) throw new StudioError("invalid", "Unknown test object: " + target);
    const deadline = performance.now() + timeout;
    const { locator, fallback } = await resolveWebLocator(frame ?? page, object, target, deadline, signal, mayBeMissing);
    cancelIfNeeded();
    if (fallback) row.locatorFallback = { ...fallback, revision: project.objectRevisions?.[target] };
    return run(locator, Math.max(1, Math.ceil(deadline - performance.now())), row);
  }

  function elementStep<T>(action: keyof WebKeywords, target: string,
    run: (locator: Locator, remaining: number, row: Step) => Promise<T>, mayBeMissing = false): Promise<T> {
    return step(action, row => useElement(target, row, run, mayBeMissing), target);
  }

  async function until<T>(read: (remaining: number) => Promise<T>, matches: (value: T) => boolean, budget = timeout): Promise<T> {
    const deadline = performance.now() + budget;
    let value: T;
    do {
      cancelIfNeeded();
      const remaining = Math.max(1, Math.ceil(deadline - performance.now()));
      value = await read(remaining);
      if (matches(value)) return value;
      const delay = Math.min(50, deadline - performance.now());
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    } while (performance.now() < deadline);
    return value;
  }

  async function assertValue(expected: string, row: Step, read: (remaining: number) => Promise<string | null>, budget = timeout,
    matches: (value: string | null) => boolean = value => value === expected) {
    row.expected = expected;
    try {
      row.actual = await until(async remaining => {
        row.actual = await read(remaining);
        return row.actual;
      }, matches, budget);
    } catch (error) {
      if (row.actual === undefined || !(error instanceof Error) || error.name !== "TimeoutError") throw error;
      // Keep the last observed value if the final read used up the polling deadline.
    }
    if (row.actual === undefined || !matches(row.actual)) throw new StudioError("failed", "The actual value differed from the expected value.");
  }

  function checkTextPart(action: "verifyTextContains" | "verifyTextNotContains", target: string, text: string) {
    return elementStep(action, target, (locator, budget, row) => {
      if (typeof text !== "string" || text.length === 0) throw new StudioError("invalid", "Enter a non-empty text fragment.");
      const included = action === "verifyTextContains";
      const expected = (included ? "Contains " : "Does not contain ") + JSON.stringify(text);
      return assertValue(expected, row, wait => locator.innerText({ timeout: wait }), budget,
        value => value !== null && value.includes(text) === included);
    });
  }

  function checkAttribute(action: "verifyElementHasAttribute" | "verifyElementNotHasAttribute", target: string, name: string) {
    return elementStep(action, target, (locator, budget, row) => {
      if (typeof name !== "string" || !name || /\s/.test(name)) throw new StudioError("invalid", "Enter an attribute name without whitespace.");
      const describe = (present: boolean) => name + (present ? " present" : " absent");
      return assertValue(describe(action === "verifyElementHasAttribute"), row,
        async wait => describe((await locator.getAttribute(name, { timeout: wait })) !== null), budget);
    });
  }

  async function navigation(navigate: () => ReturnType<Page["goto"]>, history = false) {
    frame = undefined;
    try {
      const response = await navigate();
      if (history && !response) {
        throw new StudioError("failed", "The browser has no document in that history direction.");
      }
      if (!response || !response.ok()) {
        throw new StudioError("blocked", "The application returned HTTP " + (response?.status() ?? "no response") + ".");
      }
    } catch (error) {
      if (error instanceof StudioError) throw error;
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new StudioError("blocked", "The page did not reach DOMContentLoaded within " + navigationTimeout + " ms.");
      }
      const code = error instanceof Error ? error.message.match(/\b(?:net::)?ERR_[A-Z_]+\b/)?.[0] : undefined;
      throw new StudioError("blocked", "The application URL could not be reached" + (code ? " (" + code + ")" : "") + ".");
    }
  }

  function open(path: string) {
    const url = profileUrl(project.profile.baseUrl, path);
    return navigation(() => page.goto(url, navigationOptions));
  }

  function setActivePage(next: Page | undefined, description: string) {
    if (!next || next.isClosed()) throw new StudioError("failed", "No open window matched " + description + ".");
    page = next;
    frame = undefined;
  }

  async function projectFile(path: string): Promise<string> {
    const root = project.root;
    if (!root || isAbsolute(path)) throw new StudioError("invalid", "Upload requires a path relative to the project.");
    const candidate = resolve(root, path);
    const local = relative(root, candidate);
    if (!local || local === ".." || local.startsWith(".." + sep) || isAbsolute(local)) {
      throw new StudioError("invalid", "Upload path leaves the project.");
    }
    try {
      let current = root;
      let info = await lstat(current);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new StudioError("invalid", "Upload requires a regular project directory.");
      for (const entry of local.split(sep)) {
        current = join(current, entry);
        info = await lstat(current);
        if (info.isSymbolicLink()) throw new StudioError("invalid", "Upload paths cannot include symbolic links.");
      }
      if (!info.isFile()) throw new StudioError("invalid", "Upload requires a regular file inside the project.");
      return candidate;
    } catch (error) {
      if (error instanceof StudioError) throw error;
      throw new StudioError("invalid", "Could not open the upload file inside the project.");
    }
  }

  const web: TestContext = {
    ws, mobile, windows,
    ...createWebChecks({ step, elementStep, assertValue, until, page: () => page, setActivePage, baseUrl: project.profile.baseUrl }),
    inputText(name) {
      const variables = cases.variables?.() ?? project.profile.variables;
      if (typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || !Object.hasOwn(variables, name))
        throw new StudioError("invalid", "Missing test input. Check the profile or suite column binding for " + name + ".");
      return String(variables[name]);
    },
    callTestCase: (id, inputs) => step("callTestCase", () => cases.call(web, id, inputs), id),
    callKeyword: (id, inputs) => step("callKeyword", () => cases.callKeyword(web, id, inputs), id),
    openBrowser: path => step("openBrowser", () => open(path)),
    closeBrowser: () => step("closeBrowser", () => page.context().close()),
    navigateToUrl: path => step("navigateToUrl", () => open(path)),
    back: () => step("back", () => navigation(() => page.goBack(navigationOptions), true)),
    forward: () => step("forward", () => navigation(() => page.goForward(navigationOptions), true)),
    reload: () => step("reload", () => navigation(() => page.reload(navigationOptions))),
    getTitle: () => step("getTitle", () => page.title()),
    takeScreenshot: () => step("takeScreenshot", row => captureScreenshot(page, row, timeout, secrets)),
    getUrl: () => step("getUrl", async () => page.url()),
    setText: (target, value) => elementStep("setText", target, (locator, timeout) => locator.fill(value, { timeout })),
    setEncryptedText: (target, reference) => step("setEncryptedText", async row => {
      if (!/^[A-Z_][A-Z0-9_]*$/.test(reference)) throw new StudioError("invalid", "Use an environment variable name for a secret.");
      const secret = process.env[reference];
      if (!secret) throw new StudioError("blocked", "Required environment variable is missing: " + reference);
      secrets.add(secret);
      await useElement(target, row, (locator, timeout) => locator.fill(secret, { timeout }));
    }, target),
    clearText: target => elementStep("clearText", target, (locator, timeout) => locator.clear({ timeout })),
    typeText: (target, value) => elementStep("typeText", target, (locator, timeout) => locator.pressSequentially(value, { timeout })),
    focus: target => elementStep("focus", target, (locator, timeout) => locator.focus({ timeout })),
    click: target => elementStep("click", target, (locator, timeout) => locator.click({ timeout })),
    doubleClick: target => elementStep("doubleClick", target, (locator, timeout) => locator.dblclick({ timeout })),
    rightClick: target => elementStep("rightClick", target, (locator, timeout) => locator.click({ button: "right", timeout })),
    selectOption: (target, label) => elementStep("selectOption", target, async (locator, timeout) => {
      await locator.selectOption({ label }, { timeout });
    }),
    selectOptionByValue: (target, value) => elementStep("selectOptionByValue", target, async (locator, timeout) => {
      await locator.selectOption({ value }, { timeout });
    }),
    selectOptionByIndex: (target, index) => step("selectOptionByIndex", async row => {
      if (!Number.isSafeInteger(index) || index < 0) throw new StudioError("invalid", "Option index must be a non-negative integer.");
      await useElement(target, row, (locator, timeout) => locator.selectOption({ index }, { timeout }));
    }, target),
    deselectAllOptions: target => elementStep("deselectAllOptions", target, async (locator, timeout) => {
      if (await locator.getAttribute("multiple", { timeout }) === null) {
        throw new StudioError("invalid", "Deselect all requires a multiple-selection control.");
      }
      await locator.selectOption([], { timeout });
    }),
    uploadFile: (target, path) => step("uploadFile", async row => {
      const filename = await projectFile(path);
      await useElement(target, row, (locator, timeout) => locator.setInputFiles(filename, { timeout }));
    }, target),
    check: target => elementStep("check", target, (locator, timeout) => locator.check({ timeout })),
    uncheck: target => elementStep("uncheck", target, (locator, timeout) => locator.uncheck({ timeout })),
    press: (target, key) => elementStep("press", target, (locator, timeout) => locator.press(key, { timeout })),
    hover: target => elementStep("hover", target, (locator, timeout) => locator.hover({ timeout })),
    scrollToElement: target => elementStep("scrollToElement", target, (locator, timeout) => locator.scrollIntoViewIfNeeded({ timeout })),
    setViewportSize: (width, height) => step("setViewportSize", async () => {
      if (![width, height].every(value => Number.isSafeInteger(value) && value > 0 && value <= 4096)) {
        throw new StudioError("invalid", "Viewport dimensions must be integers from 1 to 4096.");
      }
      await page.setViewportSize({ width, height });
    }),
    switchToFrame: target => elementStep("switchToFrame", target, async (frameElement, timeout) => {
      const tag = await frameElement.evaluate(node => node.tagName, undefined, { timeout });
      if (!["IFRAME", "FRAME"].includes(tag)) throw new StudioError("invalid", "The test object is not a frame.");
      frame = frameElement.contentFrame();
    }),
    switchToDefaultContent: () => step("switchToDefaultContent", async () => { frame = undefined; }),
    switchToWindowIndex: index => step("switchToWindowIndex", async () => {
      if (!Number.isSafeInteger(index) || index < 0) throw new StudioError("invalid", "Window index must be a non-negative integer.");
      const selected = await until(async () => page.context().pages()[index], candidate => !!candidate);
      setActivePage(selected, "index " + index);
    }),
    switchToWindowTitle: title => step("switchToWindowTitle", async () => {
      const matches = await until(async () => {
        const pages = page.context().pages();
        const titles = await Promise.all(pages.map(candidate => candidate.title()));
        return pages.filter((_, index) => titles[index] === title);
      }, pages => pages.length > 0);
      if (matches.length > 1) throw new StudioError("failed", "Multiple open windows share the requested title.");
      setActivePage(matches[0], "the requested title");
    }),
    waitForElementPresent: target => elementStep("waitForElementPresent", target, (locator, timeout) => locator.waitFor({ state: "attached", timeout })),
    waitForElementVisible: target => elementStep("waitForElementVisible", target, (locator, timeout) => locator.waitFor({ state: "visible", timeout })),
    waitForElementHidden: target => elementStep("waitForElementHidden", target, (locator, timeout) => locator.waitFor({ state: "hidden", timeout }), true),
    waitForElementClickable: target => elementStep("waitForElementClickable", target, (locator, timeout) => locator.click({ trial: true, timeout })),
    getText: target => elementStep("getText", target, (locator, timeout) => locator.innerText({ timeout })),
    getValue: target => elementStep("getValue", target, (locator, timeout) => locator.inputValue({ timeout })),
    getAttribute: (target, name) => elementStep("getAttribute", target, (locator, timeout) => locator.getAttribute(name, { timeout })),
    verifyText: (target, value) => elementStep("verifyText", target, (locator, budget, row) =>
      assertValue(value, row, timeout => locator.innerText({ timeout }), budget)),
    verifyTextContains: (target, text) => checkTextPart("verifyTextContains", target, text),
    verifyTextNotContains: (target, text) => checkTextPart("verifyTextNotContains", target, text),
    verifyValue: (target, value) => elementStep("verifyValue", target, (locator, budget, row) =>
      assertValue(value, row, timeout => locator.inputValue({ timeout }), budget)),
    verifyElementVisible: target => elementStep("verifyElementVisible", target, (locator, timeout) => locator.waitFor({ state: "visible", timeout })),
    verifyElementNotVisible: target => elementStep("verifyElementNotVisible", target, (locator, timeout) => locator.waitFor({ state: "hidden", timeout }), true),
    verifyElementChecked: target => elementStep("verifyElementChecked", target, (locator, budget, row) =>
      assertValue("true", row, async timeout => String(await locator.isChecked({ timeout })), budget)),
    verifyElementNotChecked: target => elementStep("verifyElementNotChecked", target, (locator, budget, row) =>
      assertValue("false", row, async timeout => String(await locator.isChecked({ timeout })), budget)),
    verifyElementEnabled: target => elementStep("verifyElementEnabled", target, (locator, budget, row) =>
      assertValue("true", row, async timeout => String(await locator.isEnabled({ timeout })), budget)),
    verifyElementDisabled: target => elementStep("verifyElementDisabled", target, (locator, budget, row) =>
      assertValue("false", row, async timeout => String(await locator.isEnabled({ timeout })), budget)),
    verifyElementEditable: target => elementStep("verifyElementEditable", target, (locator, budget, row) =>
      assertValue("true", row, async timeout => String(await locator.isEditable({ timeout })), budget)),
    verifyElementNotEditable: target => elementStep("verifyElementNotEditable", target, (locator, budget, row) =>
      assertValue("false", row, async timeout => String(await locator.isEditable({ timeout })), budget)),
    verifyElementPresent: target => elementStep("verifyElementPresent", target, (locator, timeout) =>
      locator.waitFor({ state: "attached", timeout })),
    verifyElementNotPresent: target => elementStep("verifyElementNotPresent", target, (locator, budget, row) =>
      assertValue("0", row, async () => String(await locator.count()), budget), true),
    verifyAttribute: (target, name, value) => elementStep("verifyAttribute", target, (locator, budget, row) =>
      assertValue(value, row, timeout => locator.getAttribute(name, { timeout }), budget)),
    verifyElementHasAttribute: (target, name) => checkAttribute("verifyElementHasAttribute", target, name),
    verifyElementNotHasAttribute: (target, name) => checkAttribute("verifyElementNotHasAttribute", target, name),
    verifyTitle: title => step("verifyTitle", row => assertValue(title, row, () => page.title())),
    verifyUrl: path => step("verifyUrl", row => assertValue(profileUrl(project.profile.baseUrl, path), row, async () => page.url()))
  };
  return web;
}
