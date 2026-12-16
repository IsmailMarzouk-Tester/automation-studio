import type { TestContext } from "../../../packages/core/model.ts";

export default async function testCase(studio: TestContext) {
  await studio.windows.click("settings");
  await studio.windows.setText("displayName", "Temporary");
  await studio.windows.click("cancel");
  await studio.windows.verifyText("currentName", "Original");
}
