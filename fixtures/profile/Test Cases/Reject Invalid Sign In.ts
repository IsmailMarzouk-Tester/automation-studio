import type { TestScript } from "../../../packages/core/model.ts";

const test: TestScript = async (WebUI, GlobalVariable) => {
  await WebUI.openBrowser("/login");
  await WebUI.waitForElementHidden("login/error");
  await WebUI.setText("login/user", String(GlobalVariable.demoUser));
  await WebUI.setText("login/password", "incorrect-demo-password");
  await WebUI.press("login/password", "Enter");
  await WebUI.verifyElementVisible("login/error");
  await WebUI.verifyText("login/error", "Invalid sign-in");
  await WebUI.verifyUrl("/login");
};

export default test;
