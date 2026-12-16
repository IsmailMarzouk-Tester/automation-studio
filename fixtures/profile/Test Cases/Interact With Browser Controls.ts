import assert from "node:assert/strict";
import type { TestScript } from "../../../packages/core/model.ts";

const test: TestScript = async WebUI => {
  await WebUI.openBrowser("/controls");
  await WebUI.setViewportSize(1024, 800);
  await WebUI.waitForElementPresent("controls/note");
  await WebUI.verifyElementPresent("controls/note");
  await WebUI.verifyElementNotPresent("profile/save");
  await WebUI.verifyElementEnabled("controls/note");
  await WebUI.verifyElementEditable("controls/note");
  await WebUI.verifyElementDisabled("controls/lockedNote");
  await WebUI.verifyElementHasAttribute("controls/lockedNote", "disabled");
  await WebUI.verifyElementNotHasAttribute("controls/note", "disabled");
  await WebUI.verifyElementNotEditable("controls/lockedNote");
  assert.equal(await WebUI.getValue("controls/lockedNote"), "Locked");
  await WebUI.focus("controls/note");
  await WebUI.clearText("controls/note");
  await WebUI.typeText("controls/note", "Recorded UI input");
  await WebUI.verifyValue("controls/note", "Recorded UI input");
  await WebUI.verifyAttribute("controls/note", "name", "note");

  await WebUI.selectOption("controls/topics", "Web");
  await WebUI.verifyValue("controls/topics", "web");
  await WebUI.selectOptionByValue("controls/topics", "api");
  await WebUI.verifyValue("controls/topics", "api");
  await WebUI.selectOptionByIndex("controls/topics", 0);
  await WebUI.verifyValue("controls/topics", "web");
  await WebUI.deselectAllOptions("controls/topics");
  await WebUI.verifyValue("controls/topics", "");

  await WebUI.check("controls/subscribe");
  await WebUI.verifyElementChecked("controls/subscribe");
  await WebUI.uncheck("controls/subscribe");
  await WebUI.verifyElementNotChecked("controls/subscribe");
  await WebUI.verifyAttribute("controls/subscribe", "type", "checkbox");
  await WebUI.scrollToElement("controls/action");
  await WebUI.hover("controls/action");
  await WebUI.doubleClick("controls/action");
  await WebUI.verifyText("controls/actionResult", "Double click");
  await WebUI.verifyTextContains("controls/actionResult", "Double");
  await WebUI.verifyTextNotContains("controls/actionResult", "Right");
  await WebUI.rightClick("controls/action");
  assert.equal(await WebUI.getText("controls/actionResult"), "Right click");
  await WebUI.uploadFile("controls/attachment", "Data Files/attachment.txt");
  await WebUI.verifyText("controls/filename", "attachment.txt");
  assert.equal(await WebUI.getAttribute("controls/attachment", "type"), "file");

  await WebUI.switchToFrame("controls/detailsFrame");
  await WebUI.waitForElementVisible("controls/frameHeading");
  await WebUI.verifyText("controls/frameHeading", "Embedded details");
  await WebUI.switchToDefaultContent();
  await WebUI.click("controls/openDetails");
  await WebUI.switchToWindowTitle("Details window");
  await WebUI.verifyText("controls/popupHeading", "Details window");
  await WebUI.switchToWindowIndex(0);
  await WebUI.verifyTitle("Controls");
};

export default test;
