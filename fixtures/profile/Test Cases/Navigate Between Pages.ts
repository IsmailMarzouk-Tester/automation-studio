import assert from "node:assert/strict";
import type { TestScript } from "../../../packages/core/model.ts";

const test: TestScript = async WebUI => {
  await WebUI.openBrowser("/");
  await WebUI.waitForElementClickable("navigation/signIn");
  await WebUI.click("navigation/signIn");
  assert.equal(await WebUI.getTitle(), "Sign in");
  assert.ok((await WebUI.getUrl()).endsWith("/login"));
  await WebUI.verifyTitle("Sign in");
  await WebUI.back();
  await WebUI.verifyTitle("Profile settings");
  await WebUI.forward();
  await WebUI.verifyUrl("/login");
  await WebUI.navigateToUrl("/controls");
  await WebUI.verifyTitle("Controls");
};

export default test;
