import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { StudioError } from "../core/model.ts";
import type { DataScalar } from "./suite-data.ts";

const execute = promisify(execFile);
const reader = fileURLToPath(new URL("./excel-data.py", import.meta.url));
export type Sheet = { sheet: string; sha256: string; columns: string[]; rows: [number, DataScalar[]][] };

export async function readExcelSheet(filename: string, sheet?: string, signal?: AbortSignal): Promise<Sheet> {
  const candidates = process.env.STUDIO_PYTHON ? [[process.env.STUDIO_PYTHON]] :
    process.platform === "win32" ? [["python"], ["py", "-3"]] : [["python3"]];
  for (const [command, ...initial] of candidates) {
    if (signal?.aborted) throw new StudioError("cancelled", "Suite cancelled during Excel discovery.");
    let stdout: string;
    try {
      ({ stdout } = await execute(command, [...initial, "-I", "-B", "-X", "utf8", reader, filename, sheet ?? ""], {
        windowsHide: true, encoding: "utf8", timeout: 30000, maxBuffer: 8 * 1024 * 1024, signal
      }));
    } catch (error) {
      if (signal?.aborted) throw new StudioError("cancelled", "Suite cancelled during Excel discovery.");
      const cause = error as NodeJS.ErrnoException & { killed?: boolean };
      if (cause.code === "ENOENT" || Number(cause.code) === 9009) continue;
      if (cause.killed) throw new StudioError("blocked", "The Excel reader did not finish within 30 seconds.");
      throw new StudioError("blocked", "Could not run the Excel reader. Check the selected Python environment.");
    }
    let result: Sheet | { outcome: "invalid" | "blocked"; reason: string };
    try { result = JSON.parse(stdout); }
    catch { throw new StudioError("blocked", "The Excel reader returned an unreadable response."); }
    if ("outcome" in result) throw new StudioError(result.outcome, result.reason);
    return result;
  }
  throw new StudioError("blocked", "Excel requires Python 3 with openpyxl. Select the interpreter with STUDIO_PYTHON.");
}
