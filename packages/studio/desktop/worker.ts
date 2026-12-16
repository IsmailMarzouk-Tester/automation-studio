import { runStudioTest } from "../run-case.ts";
import { runStudioGroup } from "../run-group.ts";
import type { GroupTarget } from "../run-group.ts";
import type { RunTarget } from "../../runner/saved-test.ts";
import { StudioError } from "../../core/model.ts";

const parent = process.parentPort;
if (!parent) throw new Error("The Studio worker must be launched by Electron.");

const controller = new AbortController();
const shutdown = () => controller.abort();
let running = false;
parent.on("message", async (event: { data: { kind: string; target?: RunTarget | GroupTarget } }) => {
  if (event.data.kind === "cancel") return shutdown();
  if (running || event.data.kind !== "run" || !event.data.target) return;
  running = true;
  try {
    const target = event.data.target;
    const result = "kind" in target ? await runStudioGroup(target, controller.signal)
      : await runStudioTest(target, controller.signal, progress => parent.postMessage({ kind: "step", progress }));
    parent.postMessage({ kind: "result", result });
  } catch (cause) {
    parent.postMessage({ kind: "error", message: cause instanceof StudioError ? cause.message : "The test could not be started." });
  }
});
