import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { BrowserContext } from "playwright";
import type { BrowserEvidence } from "../core/model.ts";

export async function trackFailureEvidence(context: BrowserContext, output: string, id: string) {
  const evidence: BrowserEvidence = { files: [], issues: [] };
  let tracing = false;
  try {
    await context.tracing.start({ screenshots: true, snapshots: true });
    tracing = true;
  } catch { evidence.issues.push("Playwright tracing could not start."); }

  let screenshot: Buffer | undefined;
  async function capture() {
    if (screenshot) return;
    const page = context.pages().at(-1);
    if (!page || page.isClosed()) return;
    screenshot = await page.screenshot({ mask: [page.locator('input[type="password"]')], timeout: 2500 }).catch(() => undefined);
  }

  async function finish(failed: boolean, usedSecret: boolean): Promise<BrowserEvidence | undefined> {
    if (!failed || usedSecret) {
      if (tracing) await context.tracing.stop().catch(() => undefined);
      return failed ? { files: [], issues: ["Evidence withheld because the test used encrypted input or request credentials."] } : undefined;
    }
    const folder = resolve(output, "evidence", id);
    try { await mkdir(folder, { recursive: true }); }
    catch {
      if (tracing) await context.tracing.stop().catch(() => undefined);
      evidence.issues.push("Could not create the browser evidence folder.");
      return evidence;
    }
    try {
      await capture();
      if (!screenshot) throw new Error();
      await writeFile(join(folder, "failure.png"), screenshot);
      evidence.files.push("failure.png");
    } catch { evidence.issues.push("The browser screenshot could not be saved."); }
    if (tracing) {
      try {
        await context.tracing.stop({ path: join(folder, "trace.zip") });
        evidence.files.push("trace.zip");
      } catch { evidence.issues.push("The Playwright trace could not be saved."); }
    }
    return evidence;
  }

  return { capture, finish };
}
