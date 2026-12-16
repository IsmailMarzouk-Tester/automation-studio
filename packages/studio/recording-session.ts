import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { StudioError } from "../core/model.ts";
import { readProject } from "../core/project.ts";
import { launchBrowser } from "../engine-web/browser.ts";
import { attachRecorder } from "../recorder/record.ts";
import type { CaptureResult } from "../recorder/record.ts";
import { beginObjectSpy } from "../recorder/object-spy.ts";
import { fixtureResponse } from "../../fixtures/profile/fixture.ts";
import { saveRecording } from "./recording-files.ts";
import type { RecordTarget } from "./session.ts";

export class RecordingSession {
  readonly page: Page;
  private readonly browser: Browser;
  private readonly target: RecordTarget;
  private readonly baseUrl: string;
  private readonly recorder: Awaited<ReturnType<typeof attachRecorder>>;
  private captured: CaptureResult | undefined;
  private busy = false;
  private disposed = false;

  private constructor(page: Page, browser: Browser, target: RecordTarget, baseUrl: string, recorder: Awaited<ReturnType<typeof attachRecorder>>) {
    this.page = page;
    this.browser = browser;
    this.target = target;
    this.baseUrl = baseUrl;
    this.recorder = recorder;
  }

  static async start(target: RecordTarget, headless = false) {
    const project = await readProject(join(target.root, "project.studio.json"), target.profile);
    const browser = await launchBrowser(target.browser, headless);
    try {
      const context = await browser.newContext();
      if (target.demo) {
        await context.route("**/*", route => {
          const url = route.request().url();
          return new URL(url).origin === "https://studio-fixture.test" ? route.fulfill(fixtureResponse(url)) : route.abort();
        });
      }
      const page = await context.newPage();
      if (project.profile.navigationTimeoutMs !== undefined) page.setDefaultNavigationTimeout(project.profile.navigationTimeoutMs);
      const recorder = await attachRecorder(page, project.profile.baseUrl, target.path);
      return new RecordingSession(page, browser, target, project.profile.baseUrl, recorder);
    } catch (cause) {
      await browser.close().catch(() => undefined);
      throw cause;
    }
  }

  private async perform<T>(work: () => Promise<T>): Promise<T> {
    if (this.disposed || this.busy) throw new StudioError("invalid", "The recording is closed or another recording action is in progress.");
    this.busy = true;
    try { return await work(); }
    finally { this.busy = false; }
  }

  async pause(paused: boolean) {
    return this.perform(async () => {
      if (this.captured) throw new StudioError("invalid", "Recording has stopped. Save or discard it.");
      if (paused) await this.recorder.pause();
      else this.recorder.resume();
    });
  }

  async pickExpectedValue(expected: string) {
    return this.perform(async () => {
      if (this.captured) throw new StudioError("invalid", "Recording has stopped. Save or discard it.");
      const spy = await beginObjectSpy(this.page, this.baseUrl);
      const locator = await spy.result();
      if (!locator) return false;
      await this.recorder.verifyValue(locator, expected);
      return true;
    });
  }

  async save(name: string) {
    return this.perform(async () => {
      if (!this.captured) {
        this.captured = await this.recorder.stop();
        await this.browser.close().catch(() => undefined);
      }
      const project = await readProject(join(this.target.root, "project.studio.json"), this.target.profile);
      const saved = await saveRecording({ ...project, root: this.target.root }, name, this.captured);
      this.disposed = true;
      return saved;
    });
  }

  async discard() {
    this.disposed = true;
    await this.browser.close().catch(() => undefined);
  }
}
