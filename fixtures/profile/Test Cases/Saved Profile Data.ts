import type { TestScript } from "../../../packages/core/model.ts";

const test: TestScript = async (web, variables) => {
  const name = variables.displayName;
  if (typeof name !== "string" || !name) throw new Error("The suite must bind displayName.");
  await web.openBrowser("/");
  await web.verifyValue("profile/name", "Original");
  await web.callTestCase("Reusable/Update Name.ts", { displayName: name });
};
export default test;
