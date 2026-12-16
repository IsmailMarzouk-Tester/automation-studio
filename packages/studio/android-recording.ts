import { randomUUID } from "node:crypto";
import { mkdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { StudioError } from "../core/model.ts";
import type { Mobile, Project } from "../core/model.ts";
import type { AndroidObject } from "../core/android.ts";
import { regularDirectory } from "../core/test-case.ts";
import { recordingDraftHeader, renderCase } from "../core/test-source.ts";
import { readProject } from "../core/project.ts";
import { androidFixture } from "../../fixtures/android/fixture.ts";
import { connectAndroid, elementKey, findVisible } from "../engine-mobile/android.ts";
import type { AndroidSession, ConnectAndroid } from "../engine-mobile/android.ts";
import { createTestCase } from "./project-files.ts";

export type SpyElement = { token: string; locator: AndroidObject; protected: boolean };
export type CaptureAction = { name: keyof Mobile; token?: string; text?: string };
type Captured = { name: keyof Mobile; locator?: AndroidObject; text?: string };
type State = { elements: SpyElement[]; steps: number; verified: boolean; simulated: boolean };
const locatorKey = (s: AndroidObject) => JSON.stringify([s.kind, s.value]);

export class AndroidRecording {
  private elements: SpyElement[] = [];
  private captured: Captured[] = [];
  private active: Promise<unknown> | undefined;
  private closing: Promise<void> | undefined;
  private project: Project;
  private driver: AndroidSession;
  private simulated: boolean;
  private profileName: string;
  private constructor(project: Project, driver: AndroidSession, simulated: boolean, profileName: string) {
    this.project = project; this.driver = driver; this.simulated = simulated; this.profileName = profileName;
  }
  static async start(root: string, profile: string, demo: boolean, connect?: ConnectAndroid) {
    const project = await readProject(join(root, "project.studio.json"), profile);
    const target = project.profile.android;
    if (!target) throw new StudioError("invalid", "Choose a profile with an Android target.");
    const driver = await (connect ?? (demo ? androidFixture(project.profile.baseUrl) : connectAndroid))(target, Math.min(30000, project.profile.runTimeoutMs));
    return new AndroidRecording(project, driver, demo, profile);
  }
  private async exclusive<T>(action: () => Promise<T>) {
    if (this.closing || this.active) throw new StudioError("invalid", "Finish the current Android operation first.");
    const pending = Promise.resolve().then(action);
    this.active = pending;
    try { return await pending; } finally { this.active = undefined; }
  }
  private state(): State {
    return { elements: this.elements, steps: this.captured.length, verified: this.captured.some(s => s.name.startsWith("verify")), simulated: this.simulated };
  }
  inspect() {
    return this.exclusive(async () => {
      this.elements = [];
      const target = this.project.profile.android!;
      const rows = await this.driver.findElements("xpath", "//*[@package='" + target.appPackage + "' and (string-length(@content-desc)>0 or string-length(@resource-id)>0)]");
      if (rows.length > 150) throw new StudioError("invalid", "This screen contains over 150 named elements. Open a smaller view or author the locator in the repository.");
      const elements: SpyElement[] = [];
      for (const row of rows) {
        const id = row[elementKey];
        if (typeof id !== "string" || !(await this.driver.isElementDisplayed(id))) continue;
        const protectedField = String(await this.driver.getElementAttribute(id, "password")) !== "false";
        const description = protectedField ? null : await this.driver.getElementAttribute(id, "content-desc");
        const resource = await this.driver.getElementAttribute(id, "resource-id");
        const locator: AndroidObject | undefined = description ? { kind: "accessibilityId", value: description } :
          resource ? { kind: "resourceId", value: resource } : undefined;
        if (locator) elements.push({ token: randomUUID(), locator, protected: protectedField });
      }
      this.elements = elements;
      return this.state();
    });
  }
  perform(input: CaptureAction) {
    return this.exclusive(async () => {
      if (!input || !["tap", "back", "setText", "verifyVisible", "verifyText"].includes(input.name)) throw new StudioError("invalid", "Choose a recorder action.");
      let locator: AndroidObject | undefined;
      const hasText = input.name === "setText" || input.name === "verifyText";
      if (hasText && (typeof input.text !== "string" || input.text.length > 4096)) throw new StudioError("invalid", "Enter up to 4096 characters of test data.");
      if (input.name === "back") await this.driver.back();
      else {
        const selected = this.elements.find(row => row.token === input.token);
        if (!selected) throw new StudioError("invalid", "Refresh and select an element on the current screen.");
        locator = selected.locator;
        const timeout = this.project.profile.timeoutMs;
        const signal = AbortSignal.timeout(timeout);
        const id = await findVisible(this.driver, locator, performance.now() + timeout, signal);
        if (hasText && (selected.protected || String(await this.driver.getElementAttribute(id, "password")) !== "false")) {
          throw new StudioError("invalid", "Text recording is unavailable on a protected field.");
        }
        if (input.name === "tap") await this.driver.elementClick(id);
        if (input.name === "setText") { await this.driver.elementClear(id); await this.driver.elementSendKeys(id, input.text!); }
        if (input.name === "verifyText" && await this.driver.getElementText(id) !== input.text) {
          throw new StudioError("failed", "The selected element does not contain the expected text.");
        }
      }
      this.captured.push({ name: input.name, locator, ...(hasText ? { text: input.text } : {}) });
      if (["tap", "back", "setText"].includes(input.name)) this.elements = [];
      return this.state();
    });
  }
  save(name: string) {
    return this.exclusive(async () => {
      if (!this.captured.length) throw new StudioError("invalid", "Record a step before saving.");
      const root = this.project.root!;
      const repo = join(root, "Object Repository");
      await regularDirectory(repo);
      const fresh = await readProject(join(root, "project.studio.json"), this.profileName);
      const ids = new Map(Object.entries(fresh.mobileObjects ?? {}).map(([id, spec]) => [locatorKey(spec), id]));
      const group = "android-" + randomUUID();
      const folder = join(repo, group);
      const created: string[] = [];
      let madeFolder = false;
      try {
        const source: string[] = [];
        for (const step of this.captured) {
          const args: string[] = [];
          if (step.locator) {
            const key = locatorKey(step.locator);
            let id = ids.get(key);
            if (!id) {
              if (!madeFolder) { await mkdir(folder); madeFolder = true; }
              const part = "element-" + (created.length + 1);
              const file = join(folder, part + ".json");
              await writeFile(file, JSON.stringify({ platform: "android", ...step.locator }, null, 2) + "\n", { flag: "wx" });
              created.push(file);
              id = group + "/" + part;
              ids.set(key, id);
            }
            args.push(id);
          }
          if (step.text !== undefined) args.push(step.text);
          source.push("  await WebUI.mobile." + step.name + "(" + args.map(value => JSON.stringify(value)).join(", ") + ");");
        }
        const draft = !this.state().verified;
        const test = await createTestCase(root, name, (draft ? recordingDraftHeader : "") + renderCase("recordedTest", source.join("\n")), true);
        return { id: test.id, draft, createdObjects: created.length };
      } catch (error) {
        for (const file of created) await unlink(file).catch(() => undefined);
        if (madeFolder) await rmdir(folder).catch(() => undefined);
        throw error;
      }
    });
  }
  close() {
    return this.closing ??= (async () => {
      await this.active?.catch(() => undefined);
      await this.driver.deleteSession();
    })();
  }
}
