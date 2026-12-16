import { readFile } from "node:fs/promises";

export const authorTypeFile = "test-api-v8.d.ts";
export const recordingDraftHeader = "// studio-recorded-draft\n";
export const authorTypes = () => readFile(new URL("./test-api.d.ts", import.meta.url), "utf8");

export function renderCase(name: "testCase" | "recordedTest", steps = "") {
  return 'import type { TestContext, Variables } from "../Include/studio/' + authorTypeFile + '";\n\n' +
    "export default async function " + name + "(WebUI: TestContext, vars: Variables) {\n" +
    (steps ? steps + "\n" : "") + "}\n";
}
