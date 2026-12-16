import assert from "node:assert/strict";
import type { TestScript } from "../../../packages/core/model.ts";

const test: TestScript = async web => {
  await web.openBrowser("/controls");
  await web.setViewportSize(1024, 800);
  await web.verifyViewportSize(1024, 800);
  assert.equal(await web.getViewportWidth(), 1024);
  assert.equal(await web.getViewportHeight(), 800);
  await web.verifyTitleContains("Control");
  await web.verifyTitleNotContains("Error");
  await web.verifyUrlContains("/controls");
  await web.verifyUrlNotContains("/login");

  await web.verifyElementCount("controls/note", 1);
  assert.equal(await web.getElementCount("controls/note"), 1);
  await web.verifyTagName("controls/note", "INPUT");
  assert.equal(await web.getTagName("controls/note"), "input");
  await web.verifyCssValue("controls/note", "visibility", "visible");
  assert.equal(await web.getCssValue("controls/note", "visibility"), "visible");
  assert.ok(await web.getElementWidth("controls/note") > 0);
  assert.ok(await web.getElementHeight("controls/note") > 0);
  await web.focus("controls/note");
  await web.verifyElementFocused("controls/note");
  await web.blur("controls/note");
  await web.verifyElementNotFocused("controls/note");
  await web.verifyValueContains("controls/note", "Orig");
  await web.verifyValueNotContains("controls/note", "Changed");

  await web.verifyOptionCount("controls/topics", 2);
  assert.equal(await web.getOptionCount("controls/topics"), 2);
  await web.verifyOptionPresentByLabel("controls/topics", "Web");
  await web.verifyOptionPresentByValue("controls/topics", "api");
  await web.verifyOptionNotPresentByLabel("controls/topics", "Mobile");
  await web.verifyOptionNotPresentByValue("controls/topics", "mobile");
  await web.selectOptionByValue("controls/topics", "api");
  await web.verifySelectedOptionCount("controls/topics", 1);
  assert.equal(await web.getSelectedOptionCount("controls/topics"), 1);
  assert.deepEqual(await web.getSelectedOptionLabels("controls/topics"), ["API"]);
  assert.deepEqual(await web.getSelectedOptionValues("controls/topics"), ["api"]);
  await web.verifyOptionSelectedByLabel("controls/topics", "API");
  await web.verifyOptionSelectedByValue("controls/topics", "api");
  await web.verifyOptionNotSelectedByLabel("controls/topics", "Web");
  await web.verifyOptionNotSelectedByValue("controls/topics", "web");
  await web.uploadFile("controls/attachment", "Data Files/attachment.txt");
  await web.verifyText("controls/filename", "attachment.txt");
  await web.clearUpload("controls/attachment");
  await web.verifyText("controls/filename", "");

  await web.click("controls/openDetails");
  await web.verifyWindowCount(2);
  assert.equal(await web.getWindowCount(), 2);
  await web.switchToWindowUrl("/controls/popup");
  assert.equal(await web.getWindowIndex(), 1);
  await web.verifyTitle("Details window");
  await web.closeWindow();
  await web.verifyWindowCount(1);
  await web.verifyTitle("Controls");
};

export default test;
