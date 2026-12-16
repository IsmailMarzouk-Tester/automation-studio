import type { Mobile, Windows, WebKeywords, WS } from "../core/model.ts";
import type { WebChecks } from "../core/test-api.d.ts";

export type ManualName = keyof WebKeywords | `ws.${keyof WS}` | `mobile.${keyof Mobile}` | `windows.${keyof Windows}`;
type Signature = readonly ("string" | "number" | "scalar")[];

export const webChecks = {
  getOptionCount: ["string"],
  getSelectedOptionCount: ["string"],
  getSelectedOptionLabels: ["string"],
  getSelectedOptionValues: ["string"],
  verifyOptionCount: ["string", "number"],
  verifySelectedOptionCount: ["string", "number"],
  verifyOptionPresentByLabel: ["string", "string"],
  verifyOptionPresentByValue: ["string", "string"],
  verifyOptionNotPresentByLabel: ["string", "string"],
  verifyOptionNotPresentByValue: ["string", "string"],
  verifyOptionSelectedByLabel: ["string", "string"],
  verifyOptionSelectedByValue: ["string", "string"],
  verifyOptionNotSelectedByLabel: ["string", "string"],
  verifyOptionNotSelectedByValue: ["string", "string"],
  getElementCount: ["string"],
  verifyElementCount: ["string", "number"],
  getTagName: ["string"],
  verifyTagName: ["string", "string"],
  getCssValue: ["string", "string"],
  verifyCssValue: ["string", "string", "string"],
  verifyElementFocused: ["string"],
  verifyElementNotFocused: ["string"],
  blur: ["string"],
  clearUpload: ["string"],
  verifyValueContains: ["string", "string"],
  verifyValueNotContains: ["string", "string"],
  getElementWidth: ["string"],
  getElementHeight: ["string"],
  getWindowCount: [],
  verifyWindowCount: ["number"],
  getWindowIndex: [],
  switchToWindowUrl: ["string"],
  closeWindow: [],
  getViewportWidth: [],
  getViewportHeight: [],
  verifyViewportSize: ["number", "number"],
  verifyTitleContains: ["string"],
  verifyTitleNotContains: ["string"],
  verifyUrlContains: ["string"],
  verifyUrlNotContains: ["string"],
} as const satisfies Record<keyof WebChecks, Signature>;

export const signatures = {
  ...webChecks,
  "windows.click": ["string"],
  "windows.setText": ["string", "string"],
  "windows.verifyVisible": ["string"],
  "windows.verifyText": ["string", "string"],
  "mobile.tap": ["string"],
  "mobile.setText": ["string", "string"],
  "mobile.back": [],
  "mobile.verifyVisible": ["string"],
  "mobile.verifyText": ["string", "string"],
  "ws.sendRequest": ["string", "string"],
  "ws.verifyStatusCode": ["number"],
  "ws.verifyHeader": ["string", "string"],
  "ws.verifyJsonValue": ["string", "scalar"],
  "ws.verifySchema": ["string"],
  "ws.extractValue": ["string", "string"],
  callTestCase: ["string", "string"],
  callKeyword: ["string", "string"],
  openBrowser: ["string"],
  closeBrowser: [],
  navigateToUrl: ["string"],
  back: [],
  forward: [],
  reload: [],
  getTitle: [],
  takeScreenshot: [],
  getUrl: [],
  setText: ["string", "string"],
  setEncryptedText: ["string", "string"],
  clearText: ["string"],
  typeText: ["string", "string"],
  focus: ["string"],
  click: ["string"],
  doubleClick: ["string"],
  rightClick: ["string"],
  selectOption: ["string", "string"],
  selectOptionByValue: ["string", "string"],
  selectOptionByIndex: ["string", "number"],
  deselectAllOptions: ["string"],
  uploadFile: ["string", "string"],
  check: ["string"],
  uncheck: ["string"],
  press: ["string", "string"],
  hover: ["string"],
  scrollToElement: ["string"],
  setViewportSize: ["number", "number"],
  switchToFrame: ["string"],
  switchToDefaultContent: [],
  switchToWindowIndex: ["number"],
  switchToWindowTitle: ["string"],
  waitForElementPresent: ["string"],
  waitForElementVisible: ["string"],
  waitForElementHidden: ["string"],
  waitForElementClickable: ["string"],
  getText: ["string"],
  getValue: ["string"],
  getAttribute: ["string", "string"],
  verifyText: ["string", "string"],
  verifyTextContains: ["string", "string"],
  verifyTextNotContains: ["string", "string"],
  verifyValue: ["string", "string"],
  verifyElementVisible: ["string"],
  verifyElementNotVisible: ["string"],
  verifyElementChecked: ["string"],
  verifyElementNotChecked: ["string"],
  verifyElementEnabled: ["string"],
  verifyElementDisabled: ["string"],
  verifyElementEditable: ["string"],
  verifyElementNotEditable: ["string"],
  verifyElementPresent: ["string"],
  verifyElementNotPresent: ["string"],
  verifyAttribute: ["string", "string", "string"],
  verifyElementHasAttribute: ["string", "string"],
  verifyElementNotHasAttribute: ["string", "string"],
  verifyTitle: ["string"],
  verifyUrl: ["string"]
} as const satisfies Record<ManualName, Signature>;

export function isKeyword(value: string): value is ManualName {
  return Object.hasOwn(signatures, value);
}

const objectKeywords = new Set<keyof WebKeywords>([
  "setText", "setEncryptedText", "clearText", "typeText", "focus", "click", "doubleClick", "rightClick",
  "selectOption", "selectOptionByValue", "selectOptionByIndex", "deselectAllOptions", "uploadFile",
  "check", "uncheck", "press", "hover", "scrollToElement", "switchToFrame", "waitForElementPresent",
  "waitForElementVisible", "waitForElementHidden", "waitForElementClickable", "getText", "getAttribute",
  "verifyText", "verifyValue", "verifyElementVisible", "verifyElementNotVisible", "verifyElementChecked", "verifyAttribute",
  "getValue", "verifyElementNotChecked", "verifyElementEnabled", "verifyElementDisabled", "verifyElementEditable",
  "verifyElementNotEditable", "verifyElementPresent", "verifyElementNotPresent",
  "verifyTextContains", "verifyTextNotContains", "verifyElementHasAttribute", "verifyElementNotHasAttribute"
]);
export function usesTestObject(name: string) {
  if (objectKeywords.has(name as keyof WebKeywords)) return true;
  return Object.hasOwn(webChecks, name) && webChecks[name as keyof WebChecks][0] === "string" &&
    !/^(?:switchToWindowUrl|verifyTitle|verifyUrl)/.test(name);
}

const textInputs = new Set<ManualName>(["setText", "typeText", "verifyText", "verifyTextContains", "verifyTextNotContains",
  "verifyValue", "selectOption", "selectOptionByValue", "mobile.setText", "mobile.verifyText", "windows.setText",
  "windows.verifyText", "ws.verifyHeader"]);

export function acceptsTextInput(name: string, index: number) {
  if (!isKeyword(name)) return false;
  if (name === "verifyCssValue") return index === 2;
  if (/^verify(?:Title|Url)(?:Not)?Contains$/.test(name)) return index === 0;
  return index === 1 && (textInputs.has(name) || /^verifyOption.*By(?:Label|Value)$|^verifyValue(?:Not)?Contains$/.test(name));
}

export function acceptsArgumentCount(name: ManualName, count: number): boolean {
  return count === signatures[name].length || (["callTestCase", "callKeyword", "ws.sendRequest"].includes(name) && count === 1);
}
