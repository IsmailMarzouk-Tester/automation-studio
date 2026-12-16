import type { TestScript } from "../../../../packages/core/model.ts";

const test: TestScript = async (web, variables) => {
  const name = variables.displayName;
  if (typeof name !== "string" || !name) throw new Error("Call with a displayName input.");
  await web.setText("profile/name", name);
  await web.click("profile/save");
  await web.reload();
  await web.callTestCase("Reusable/Verify Name.ts");
};

export default test;
