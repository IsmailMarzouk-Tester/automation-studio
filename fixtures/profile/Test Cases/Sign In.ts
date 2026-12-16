import type { TestScript } from "../../../packages/core/model.ts";

const test: TestScript = async (WebUI, GlobalVariable) => {
  await WebUI.openBrowser("/login");
  await WebUI.setText("login/user", String(GlobalVariable.demoUser));
  await WebUI.setText("login/password", "demo-only");
  await WebUI.click("login/continue");
  await WebUI.verifyUrl("/dashboard");
  await WebUI.verifyElementVisible("login/welcome");
  await WebUI.verifyText("login/welcome", "Welcome, Studio QA");
  await WebUI.verifyElementNotVisible("login/error");
  await WebUI.closeBrowser();
};

export default test;
