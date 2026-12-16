import type { TestContext, Variables } from "../../../packages/core/model.ts";

export default async function testCase(studio: TestContext, variables: Variables) {
  const displayName = variables.displayName ?? "Studio QA";
  if (typeof displayName !== "string" || !displayName) throw new Error("The profile requires a display name.");
  await studio.mobile.tap("profile");
  await studio.mobile.setText("name", displayName);
  await studio.mobile.tap("save");
  await studio.mobile.tap("profile");
  await studio.mobile.verifyText("name", displayName);
}
