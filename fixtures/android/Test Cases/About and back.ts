import type { TestContext } from "../../../packages/core/model.ts";

export default async function testCase(studio: TestContext) {
  await studio.mobile.tap("about");
  await studio.mobile.verifyText("version", "1.0");
  await studio.mobile.back();
  await studio.mobile.verifyVisible("about");
}
