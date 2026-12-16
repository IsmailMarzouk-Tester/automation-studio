import type { TestContext } from "../../../packages/core/model.ts";

export default async function testCase(studio: TestContext) {
  await studio.windows.click("about");
  await studio.windows.verifyText("version", "1.0");
  await studio.windows.click("back");
  await studio.windows.verifyVisible("settings");
}
