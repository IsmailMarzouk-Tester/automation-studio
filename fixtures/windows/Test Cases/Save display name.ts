import type { TestContext } from "../../../packages/core/model.ts";

export default async function testCase(studio: TestContext) {
  await studio.windows.click("settings");
  await studio.windows.setText("displayName", "Team QA");
  await studio.windows.click("save");
  await studio.windows.verifyText("currentName", "Team QA");
}
