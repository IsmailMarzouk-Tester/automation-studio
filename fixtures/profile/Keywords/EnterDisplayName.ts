import type { TestScript } from "../../../packages/core/model.ts";

const enterDisplayName: TestScript = async (web, inputs) => {
  await web.setText("profile/name", String(inputs.displayName));
};

export default enterDisplayName;
