import type { TestContext, Variables } from "../../../../packages/core/model.ts";

export default async function verifySavedName(studio: TestContext, inputs: Variables) {
  const name = inputs.name;
  if (typeof name !== "string" || !name) throw new Error("Supply a non-empty name.");
  await studio.mobile.tap("profile");
  await studio.mobile.setText("name", name);
  await studio.mobile.tap("save");
  await studio.mobile.tap("profile");
  await studio.mobile.verifyText("name", name);
}
