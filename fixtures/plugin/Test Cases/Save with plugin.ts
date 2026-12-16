import type { TestContext } from "../../../packages/core/model.ts";

export default async function testCase(studio: TestContext) {
  await studio.callKeyword("account-checks/verify-saved-name", { name: "Team QA" });
}
