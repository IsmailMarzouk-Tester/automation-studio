import type { TestContext } from "../../../../packages/core/model.ts";

export default async function recordLifecycle(test: TestContext) {
  await test.ws.sendRequest("records/create");
  await test.ws.extractValue("$.id", "recordId");
  try {
    await test.ws.verifyStatusCode(201);
    await test.ws.verifyHeader("x-fixture", "profile");
    await test.ws.verifySchema("record");
    await test.ws.sendRequest("records/query");
    await test.ws.verifyStatusCode(200);
    await test.ws.verifyJsonValue("$.data.profile.name", "Studio QA");
  } finally {
    await test.ws.sendRequest("records/delete");
    await test.ws.verifyStatusCode(204);
    await test.ws.sendRequest("records/read");
    await test.ws.verifyStatusCode(404);
  }
}
