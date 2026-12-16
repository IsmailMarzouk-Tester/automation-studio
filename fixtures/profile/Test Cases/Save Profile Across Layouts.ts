import type { WebUI } from "../../../packages/core/model.ts";

export default async function saveProfileAcrossLayouts(web: WebUI) {
  await web.openBrowser("/");
  await web.setText("profile/styled-name", "Studio QA");
  await web.click("profile/save");
  await web.verifyText("profile/status", "Saved");
  await web.reload();
  await web.verifyValue("profile/styled-name", "Studio QA");
}
