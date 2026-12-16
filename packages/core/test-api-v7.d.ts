export type Variables = Readonly<Record<string, Scalar>>;
export interface WebKeywords {
  callTestCase(id: string, inputs?: Variables | string): Promise<void>;
  callKeyword(id: string, inputs?: Variables | string): Promise<void>;
  openBrowser(path: string): Promise<void>;
  closeBrowser(): Promise<void>;
  navigateToUrl(path: string): Promise<void>;
  back(): Promise<void>;
  forward(): Promise<void>;
  reload(): Promise<void>;
  getTitle(): Promise<string>;
  takeScreenshot(): Promise<void>;
  getUrl(): Promise<string>;
  setText(target: string, value: string): Promise<void>;
  setEncryptedText(target: string, environmentVariable: string): Promise<void>;
  clearText(target: string): Promise<void>;
  typeText(target: string, value: string): Promise<void>;
  focus(target: string): Promise<void>;
  click(target: string): Promise<void>;
  doubleClick(target: string): Promise<void>;
  rightClick(target: string): Promise<void>;
  selectOption(target: string, label: string): Promise<void>;
  selectOptionByValue(target: string, value: string): Promise<void>;
  selectOptionByIndex(target: string, index: number): Promise<void>;
  deselectAllOptions(target: string): Promise<void>;
  uploadFile(target: string, path: string): Promise<void>;
  check(target: string): Promise<void>;
  uncheck(target: string): Promise<void>;
  press(target: string, key: string): Promise<void>;
  hover(target: string): Promise<void>;
  scrollToElement(target: string): Promise<void>;
  setViewportSize(width: number, height: number): Promise<void>;
  switchToFrame(target: string): Promise<void>;
  switchToDefaultContent(): Promise<void>;
  switchToWindowIndex(index: number): Promise<void>;
  switchToWindowTitle(title: string): Promise<void>;
  waitForElementPresent(target: string): Promise<void>;
  waitForElementVisible(target: string): Promise<void>;
  waitForElementHidden(target: string): Promise<void>;
  waitForElementClickable(target: string): Promise<void>;
  getText(target: string): Promise<string>;
  getValue(target: string): Promise<string>;
  getAttribute(target: string, attribute: string): Promise<string | null>;
  verifyText(target: string, expected: string): Promise<void>;
  verifyTextContains(target: string, text: string): Promise<void>;
  verifyTextNotContains(target: string, text: string): Promise<void>;
  verifyValue(target: string, expected: string): Promise<void>;
  verifyElementVisible(target: string): Promise<void>;
  verifyElementNotVisible(target: string): Promise<void>;
  verifyElementChecked(target: string): Promise<void>;
  verifyElementNotChecked(target: string): Promise<void>;
  verifyElementEnabled(target: string): Promise<void>;
  verifyElementDisabled(target: string): Promise<void>;
  verifyElementEditable(target: string): Promise<void>;
  verifyElementNotEditable(target: string): Promise<void>;
  verifyElementPresent(target: string): Promise<void>;
  verifyElementNotPresent(target: string): Promise<void>;
  verifyAttribute(target: string, attribute: string, expected: string): Promise<void>;
  verifyElementHasAttribute(target: string, attribute: string): Promise<void>;
  verifyElementNotHasAttribute(target: string, attribute: string): Promise<void>;
  verifyTitle(expected: string): Promise<void>;
  verifyUrl(expectedPath: string): Promise<void>;
}

export type Scalar = string | number | boolean;
export interface WS {
  sendRequest(id: string, inputs?: Variables | string): Promise<void>;
  verifyStatusCode(expected: number): Promise<void>;
  verifyHeader(name: string, expected: string): Promise<void>;
  verifyJsonValue(path: string, expected: Scalar | null): Promise<void>;
  verifySchema(id: string): Promise<void>;
  extractValue(path: string, variable: string): Promise<Scalar>;
}
export interface Mobile {
  tap(target: string): Promise<void>;
  setText(target: string, value: string): Promise<void>;
  back(): Promise<void>;
  verifyText(target: string, expected: string): Promise<void>;
  verifyVisible(target: string): Promise<void>;
}
export interface Windows {
  click(target: string): Promise<void>;
  setText(target: string, text: string): Promise<void>;
  verifyText(target: string, expected: string): Promise<void>;
  verifyVisible(target: string): Promise<void>;
}
export interface TestContext extends WebKeywords {
  readonly ws: WS;
  readonly mobile: Mobile;
  readonly windows: Windows;
  inputText(name: string): string;
}
export type WebUI = TestContext;
export type TestScript = (web: TestContext, variables: Variables) => Promise<void>;
