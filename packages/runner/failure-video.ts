import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";

type VideoResult = { saved: boolean; issue?: string };
type RecordedPage = { context: BrowserContext; page: Page; finish: (destination?: string) => Promise<VideoResult> };

export async function startFailureVideo(browser: Browser, output: string): Promise<RecordedPage | { issue: string }> {
  const parent = resolve(output, "evidence");
  let staging: string | undefined;
  let context: BrowserContext | undefined;
  async function clearStaging() {
    if (staging && dirname(staging) === parent && basename(staging).startsWith(".video-")) {
      await rm(staging, { recursive: true, force: true });
    }
  }

  try {
    await mkdir(parent, { recursive: true });
    const directory = staging = await mkdtemp(join(parent, ".video-"));
    const recordedContext = context = await browser.newContext({ recordVideo: { dir: directory } });
    const page = await recordedContext.newPage();
    const video = page.video();
    if (!video) throw new Error("Playwright returned no video.");
    return { context: recordedContext, page, async finish(destination) {
      let saved = false;
      let issue: string | undefined;
      try {
        await recordedContext.close();
        if (destination) {
          const ready = join(directory, "retained.webm");
          await video.saveAs(ready);
          await mkdir(dirname(destination), { recursive: true });
          await rename(ready, destination);
          saved = true;
        }
      } catch {
        if (destination) issue = "The Playwright video could not be saved.";
      } finally {
        await clearStaging().catch(() => { issue ??= "The temporary Playwright video directory could not be removed."; });
      }
      return { saved, issue };
    } };
  } catch {
    await context?.close().catch(() => undefined);
    let issue = "Playwright video recording could not start. Check that the Playwright FFmpeg binary is installed.";
    await clearStaging().catch(() => { issue += " The temporary video directory could not be removed."; });
    return { issue };
  }
}
