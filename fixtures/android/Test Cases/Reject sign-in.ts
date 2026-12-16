import type { TestContext } from "../../../packages/core/model.ts";

export default async function testCase(studio: TestContext) {
  await studio.mobile.tap("login");
  await studio.mobile.setText("username", "Studio QA");
  await studio.mobile.tap("submit");
  await studio.mobile.verifyText("status", "Sign-in required");
}
