import type { WebUI } from "../../../packages/core/model.ts";

export default async function saveProfile(web: WebUI) {
  await web.openBrowser("/");
  await web.setText("profile/name", "Studio QA");
  await web.click("profile/save");
  await web.verifyText("profile/status", "Saved");
  await web.reload();
  await web.verifyValue("profile/name", "Studio QA");
}
