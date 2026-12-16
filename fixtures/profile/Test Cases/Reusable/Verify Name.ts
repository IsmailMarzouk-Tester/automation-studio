import type { TestScript } from "../../../../packages/core/model.ts";

const test: TestScript = async (web, variables) => {
  if (typeof variables.displayName !== "string") throw new Error("Expected displayName.");
  await web.verifyValue("profile/name", variables.displayName);
};
export default test;
