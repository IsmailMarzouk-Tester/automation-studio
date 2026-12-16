import type { TestContext } from "../../../../packages/core/model.ts";

export default async function checkPreparedProfile(test: TestContext) {
  await test.ws.sendRequest("records/create");
  const id = await test.ws.extractValue("$.id", "recordId");
  try {
    await test.ws.verifyStatusCode(201);
    await test.openBrowser("/records/" + encodeURIComponent(String(id)));
    await test.verifyText("profile/record-name", "Studio QA");
  } finally {
    await test.ws.sendRequest("records/delete");
    await test.ws.verifyStatusCode(204);
    await test.ws.sendRequest("records/read");
    await test.ws.verifyStatusCode(404);
  }
}
