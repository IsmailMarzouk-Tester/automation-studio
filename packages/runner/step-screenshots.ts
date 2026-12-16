import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "playwright";
import type { BrowserEvidence, Step } from "../core/model.ts";
import { StudioError } from "../core/model.ts";

export function stepScreenshots(output: string | undefined, id: string) {
  const pending: { row: Step; image: Buffer }[] = [];
  let bytes = 0;
  async function capture(page: Page, row: Step, timeout: number, secrets: Set<string>) {
    if (secrets.size) return;
    if (!output) throw new StudioError("invalid", "Choose a project or a report directory to store screenshots.");
    const image = await page.screenshot({ mask: [page.locator('input[type="password"]')], timeout });
    if (bytes + image.length > 32 * 1024 * 1024) throw new StudioError("invalid", "Step screenshots exceed 32 MiB for this test attempt.");
    bytes += image.length;
    pending.push({ row, image });
  }
  async function publish(steps: Step[], usedSecret: boolean): Promise<BrowserEvidence | undefined> {
    if (!steps.some(s => s.action === "takeScreenshot")) return;
    const evidence: BrowserEvidence = { files: [], issues: [] };
    if (usedSecret) {
      evidence.issues.push("Step screenshots withheld because the test used encrypted input or request credentials.");
      pending.length = 0;
      return evidence;
    }
    if (!output || !pending.length) return;
    const folder = join(output, "evidence", id);
    try {
      await mkdir(folder, { recursive: true });
      for (const { row, image } of pending) {
        const filename = `step-${steps.indexOf(row) + 1}.png` as const;
        await writeFile(join(folder, filename), image, { flag: "wx" });
        evidence.files.push(filename);
      }
    } catch {
      const message = "A requested step screenshot could not be saved.";
      evidence.issues.push(message);
      for (const { row } of pending.slice(evidence.files.length)) {
        row.status = "failed";
        row.reason = message;
      }
    }
    finally { pending.length = 0; }
    return evidence;
  }
  return { capture, publish };
}
