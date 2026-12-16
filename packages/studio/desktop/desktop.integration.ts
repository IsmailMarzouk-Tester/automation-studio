import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { browserApi } from "../../engine-web/browser.ts";
import { createProject } from "../create-project.ts";

const require = createRequire(import.meta.url);

test("a tester stages one file and commits it from Version control", { timeout: 90_000 }, async () => {
  const runs = fileURLToPath(new URL("../../../runs/", import.meta.url));
  await mkdir(runs, { recursive: true });
  const folder = await mkdtemp(join(runs, "desktop-git-"));
  try {
    const project = await createProject(folder, "Git demo", "https://fixture.test");
    const git = (...args: string[]) => execFileSync("git", args, { cwd: project, encoding: "utf8", windowsHide: true }).trim();
    git("init", "--quiet");
    git("config", "--local", "user.name", "Studio Tester");
    git("config", "--local", "user.email", "tester@example.invalid");
    const { _electron } = await browserApi();
    const app = await _electron.launch({ executablePath: require("electron") as string,
      args: [fileURLToPath(new URL("../dist/main.mjs", import.meta.url))] });
    try {
      await app.evaluate(({ dialog }, path) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
      }, project);
      const window = await app.firstWindow();
      await window.getByRole("button", { name: "Open project", exact: true }).click();
      await window.getByRole("button", { name: "Version control" }).click();
      const panel = window.getByRole("dialog", { name: "Version control" });
      await panel.getByRole("checkbox", { name: ".gitignore", exact: true }).check();
      await panel.getByRole("button", { name: "Stage selected" }).click();
      await panel.getByLabel("Commit message").fill("Ignore local run results");
      await panel.getByRole("button", { name: "Commit staged files (1)" }).click();
      await panel.getByText(/Created commit [a-f0-9]+/).waitFor();
      await panel.getByRole("button", { name: "Close", exact: true }).click();
      assert.equal(git("log", "-1", "--format=%s"), "Ignore local run results");
      assert.equal(git("ls-tree", "-r", "--name-only", "HEAD"), ".gitignore");
    } finally { await app.close(); }
  } finally { await rm(folder, { recursive: true, force: true, maxRetries: 3 }); }
});

test("Windows Object Spy inspects a nested screen before running the broken save journey", { timeout: 90_000 }, async () => {
  const { _electron } = await browserApi();
  const app = await _electron.launch({ executablePath: require("electron") as string,
    args: [fileURLToPath(new URL("../dist/main.mjs", import.meta.url))] });
  try {
    const window = await app.firstWindow();
    await window.getByRole("button", { name: "Windows sample", exact: true }).click();
    await window.getByRole("button", { name: "Test suites", exact: true }).click();
    const groups = window.getByRole("dialog", { name: "Test suites" });
    await groups.getByLabel("Profile", { exact: true }).selectOption("broken");
    await groups.getByLabel("Parallel tests").selectOption("3");
    await groups.getByRole("button", { name: "Run suite" }).click();
    const results = groups.getByRole("region", { name: "Run results" });
    await results.getByText("3 cases · 3 attempts").waitFor();
    const row = results.getByRole("row").filter({ hasText: "Save display name.ts" });
    assert.match(await row.innerText(), /Team QA.*Original/);
    assert.match(await row.innerText(), /failed/);
    await groups.getByRole("button", { name: "Close" }).click();
    await window.getByRole("button", { name: "Check readiness" }).click();
    const readiness = window.getByRole("dialog", { name: "Project readiness" });
    await readiness.getByRole("button", { name: "Run checks" }).click();
    await readiness.getByText("Built-in windows simulator", { exact: true }).waitFor();
    await readiness.getByRole("button", { name: "Close" }).click();
    await window.getByRole("button", { name: "Windows Object Spy", exact: true }).click();
    const spy = window.getByRole("dialog", { name: "Windows Object Spy" });
    const tree = spy.getByLabel("UI Automation tree");
    const option = tree.getByRole("option", { name: /Button settings/ });
    await tree.selectOption(await option.getAttribute("value") ?? "");
    await spy.getByRole("button", { name: "Click selected control" }).click();
    await tree.getByRole("option", { name: /Edit displayName/ }).waitFor({state:"attached"});
    await spy.getByRole("button", { name: "Close", exact:true }).click();
    await window.getByRole("complementary", { name: "Project explorer" }).getByRole("button", {name:"Save display name",exact:true}).click();
    await window.getByLabel("Profile", { exact:true }).selectOption("broken");
    await window.getByRole("button", {name:"Run test",exact:true}).click();
    const panel = window.getByRole("complementary", {name:"Run test"});
    await panel.getByText("Failed", {exact:true}).waitFor();
    assert.match(await panel.innerText(), /Team QA/);
    assert.match(await panel.innerText(), /Original/);
  } finally { await app.close(); }
});

test("the Android sample opens Spy, records a check and shows the failed native comparison", { timeout: 90_000 }, async () => {
  const { _electron } = await browserApi();
  const app = await _electron.launch({ executablePath: require("electron") as string,
    args: [fileURLToPath(new URL("../dist/main.mjs", import.meta.url))] });
  try {
    const window = await app.firstWindow();
    await window.getByRole("button", { name: "Android sample", exact: true }).click();
    await window.getByRole("button", { name: "Run history", exact: true }).waitFor();
    await window.getByRole("button", { name: "Android Spy & Recorder", exact: true }).click();
    const spy = window.getByRole("dialog", { name: "Android Spy & Recorder" });
    await spy.getByLabel("Visible element").selectOption({ label: "about (accessibilityId)" });
    await spy.getByRole("button", { name: "Tap", exact: true }).click();
    await spy.getByLabel("Visible element").selectOption({ label: "version (accessibilityId)" });
    await spy.getByLabel("Test text").fill("1.0");
    await spy.getByRole("button", { name: "Verify text", exact: true }).click();
    await spy.getByText(/2 recorded steps/).waitFor();
    await spy.getByRole("button", { name: "Discard and close" }).click();
    await window.getByRole("complementary", { name: "Project explorer" }).getByRole("button", { name: "Profile persists", exact: true }).click();
    await window.getByLabel("Profile", { exact: true }).selectOption("broken");
    await window.getByRole("button", { name: "Run test", exact: true }).click();
    const panel = window.getByRole("complementary", { name: "Run test" });
    await panel.getByText("Failed", { exact: true }).waitFor();
    assert.match(await panel.innerText(), /Expected\s+"Studio QA"/);
    assert.match(await panel.innerText(), /Actual\s+"Original"/);
    await panel.getByRole("button", { name: "Show report in folder" }).waitFor();
  } finally { await app.close(); }
});

test("desktop Manual and Script share the draft and the run result shows the broken profile", { timeout: 90_000 }, async () => {
  const executablePath = require("electron") as string;
  const { _electron } = await browserApi();
  const app = await _electron.launch({
    executablePath,
    args: [fileURLToPath(new URL("../dist/main.mjs", import.meta.url))]
  });
  try {
    const window = await app.firstWindow();
    await window.getByRole("button", { name: "New project", exact: true }).click();
    const create = window.getByRole("dialog", { name: "New project" });
    await create.getByLabel("Application base URL").waitFor();
    await create.getByRole("button", { name: "Cancel" }).click();
    await window.getByRole("button", { name: "Open sample project", exact: true }).click();
    const steps = window.getByRole("list", { name: "Test steps" });
    await steps.getByRole("button", { name: /Set text/ }).click();
    await window.getByLabel("Argument 2").fill("New test value");
    await window.getByRole("button", { name: "Apply edits" }).click();
    await steps.getByText(/New test value/).waitFor();

    await window.getByRole("complementary", { name: "Project explorer" }).getByRole("button", { name: "Sign In", exact: true }).click();
    await window.getByRole("tab", { name: /Save Profile/ }).click();
    await steps.getByText(/New test value/).waitFor();

    await window.getByRole("button", { name: "Script", exact: true }).click();
    const editor = window.getByRole("textbox", { name: "TypeScript test script" });
    await editor.waitFor();
    await window.getByRole("button", { name: "Manual", exact: true }).click();
    await steps.getByText(/New test value/).waitFor();
    await window.getByRole("button", { name: "Undo", exact: true }).click();
    await steps.getByText(/setText|Studio QA/).first().waitFor();

    await window.getByLabel("Profile").selectOption("broken");
    await window.getByLabel("Browser").selectOption(process.env.STUDIO_TEST_BROWSER || "chromium");
    await window.getByRole("button", { name: "Run test", exact: true }).click();
    const panel = window.getByRole("complementary", { name: "Run test" });
    await panel.getByRole("list", { name: "Live steps" }).waitFor();
    await panel.getByText("Failed", { exact: true }).waitFor();
    assert.match(await panel.innerText(), /Expected\s+"Studio QA"/);
    assert.match(await panel.innerText(), /Actual\s+"Original"/);
  } finally {
    await app.close();
  }
});

test("a tester can inspect and cancel a locator proposal from a completed browser run", { timeout: 90_000 }, async () => {
  const { _electron } = await browserApi();
  const app = await _electron.launch({ executablePath: require("electron") as string,
    args: [fileURLToPath(new URL("../dist/main.mjs", import.meta.url))] });
  try {
    const window = await app.firstWindow();
    await window.getByRole("button", { name: "Open sample project", exact: true }).click();
    await window.getByRole("complementary", { name: "Project explorer" })
      .getByRole("button", { name: "Save Profile Across Layouts", exact: true }).click();
    await window.getByLabel("Profile", { exact: true }).selectOption("restyled");
    await window.getByLabel("Browser").selectOption(process.env.STUDIO_TEST_BROWSER || "chromium");
    await window.getByRole("button", { name: "Run test", exact: true }).click();
    const panel = window.getByRole("complementary", { name: "Run test" });
    const review = panel.getByRole("button", { name: "Review locator change" }).first();
    await review.click();
    const dialog = window.getByRole("dialog", { name: "Review locator change" });
    await dialog.getByRole("button", { name: "Apply to repository", disabled: false }).waitFor();
    assert.match(await dialog.innerText(), /Display name/);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "hidden" });
    await review.waitFor();
  } finally { await app.close(); }
});
