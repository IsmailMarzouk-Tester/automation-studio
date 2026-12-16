import { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell, utilityProcess } from "electron";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { StudioSession } from "../session.ts";
import type { RunTarget } from "../session.ts";
import type { GroupTarget, GroupResult } from "../run-group.ts";
import type { StudioResult } from "../run-case.ts";
import { analyzeScript } from "../script-view.ts";
import { RecordingSession } from "../recording-session.ts";
import { AndroidRecording } from "../android-recording.ts";
import { channels } from "./contract.ts";
import type { StudioBridge } from "./contract.ts";
import type { StepProgress } from "../../core/model.ts";

const homepage = "studio://app/index.html";
const output = fileURLToPath(new URL(".", import.meta.url));
const root = resolve(output, "..", "..", "..");
const localData = join(root, "runs", "studio-session");
mkdirSync(localData, { recursive: true });
app.setPath("userData", localData);
app.setPath("sessionData", localData);

protocol.registerSchemesAsPrivileged([{ scheme: "studio", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

let window: BrowserWindow | undefined;
const workspace = new StudioSession();
type ActiveRun = { child: Electron.UtilityProcess; stopTimer?: ReturnType<typeof setTimeout> };
let active: ActiveRun | undefined;
let starting: { cancelled: boolean } | undefined;
let recording: RecordingSession | undefined;
let recordingStart: { cancelled: boolean } | undefined;
let android: AndroidRecording | undefined;
let androidStart: { cancelled: boolean } | undefined;

let checkingReadiness = false;
let changingGit = false;
let windowsSpy: ReturnType<StudioSession["startWindowsSpy"]> | undefined;
function activeWindows() {
  if (!windowsSpy) throw new Error("Open Windows Object Spy first.");
  return windowsSpy;
}
async function closeWindows() {
  const current = windowsSpy;
  try { await (await current)?.close(); } finally { if (windowsSpy === current) windowsSpy = undefined; }
}
function activeAndroid() {
  if (!android) throw new Error("Open Android Spy first.");
  return android;
}
async function discardAndroid() {
  if (androidStart) androidStart.cancelled = true;
  const current = android;
  try { await current?.close(); } finally { if (android === current) android = undefined; }
}

function activeRecording() {
  if (!recording) throw new Error("Start a recording first.");
  return recording;
}

async function discardRecording() {
  if (recordingStart) recordingStart.cancelled = true;
  const current = recording;
  recording = undefined;
  await current?.discard();
}

function cancelRun() {
  if (starting) starting.cancelled = true;
  const run = active;
  if (!run || run.stopTimer) return;
  run.child.postMessage({ kind: "cancel" });
  run.stopTimer = setTimeout(() => run.child.kill(), 3000);
}

function execute(target: RunTarget): Promise<StudioResult | null>;
function execute(target: GroupTarget): Promise<GroupResult | null>;
function execute(target: RunTarget | GroupTarget): Promise<StudioResult | GroupResult | null> {
  if (active) throw new Error("A test is already running.");
  const child = utilityProcess.fork(join(output, "worker.mjs"), [], { serviceName: "Automation Studio Test" });
  const run: ActiveRun = { child };
  active = run;
  return new Promise((resolveResult, reject) => {
    const finish = () => {
      if (active !== run) return false;
      active = undefined;
      clearTimeout(run.stopTimer);
      return true;
    };
    child.once("spawn", () => child.postMessage({ kind: "run", target }));
    child.on("message", (message: { kind: string; result?: StudioResult | GroupResult; message?: string; progress?: StepProgress }) => {
      if (message.kind === "step") {
        if (active === run && message.progress && window && !window.isDestroyed()) window.webContents.send(channels.onStep, message.progress);
        return;
      }
      if (message.kind !== "result" && message.kind !== "error") return;
      if (!finish()) return;
      child.kill();
      if (message.kind === "result" && message.result) resolveResult(message.result);
      else if (run.stopTimer) resolveResult(null);
      else reject(new Error(message.message ?? "The worker returned an invalid response."));
    });
    child.once("exit", code => {
      if (!finish()) return;
      if (run.stopTimer) resolveResult(null);
      else reject(new Error("The test worker exited before reporting a result (exit " + code + ")."));
    });
  });
}

async function startRun<T extends RunTarget | GroupTarget, R>(prepare: () => Promise<T>, launch: (target: T) => Promise<R | null>) {
  if (starting || active) throw new Error("A test is already running.");
  const pending = { cancelled: false };
  starting = pending;
  try {
    const target = await prepare();
    return pending.cancelled ? null : launch(target);
  } finally { starting = undefined; }
}

function bind<K extends keyof StudioBridge>(key: K, handle: StudioBridge[K]) {
  ipcMain.handle(channels[key], (event, ...args: Parameters<StudioBridge[K]>) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame ||
        event.senderFrame.url !== homepage) throw new Error("Request outside the Studio window.");
    if ((active || starting) && ["openSample", "chooseProject", "newProject", "newCase", "saveCase", "saveSetting"].includes(key)) {
      throw new Error("Stop the current run before changing the project.");
    }
    if ((recording || recordingStart) && ["openSample", "chooseProject", "newProject", "newCase", "run", "runGroup", "saveSetting"].includes(key)) {
      throw new Error("Save or discard the current recording before switching projects or running a test.");
    }
    if ((android || androidStart) && ["openSample", "chooseProject", "newProject", "newCase", "run", "runGroup", "saveSetting", "startRecording"].includes(key)) {
      throw new Error("Close Android Spy before switching projects or running a test.");
    }
    if (windowsSpy && ["openSample", "chooseProject", "newProject", "run", "runGroup", "startRecording", "startAndroid"].includes(key))
      throw new Error("Close Windows Object Spy before switching projects, recording or running a test.");
    if (checkingReadiness && ["openSample", "chooseProject", "newProject", "run", "runGroup", "startRecording", "startAndroid", "inspectWindows", "readiness", "saveSetting"].includes(key))
      throw new Error("Wait for the current readiness check to finish.");
    if (changingGit && !["gitStatus", "cancel", "showReport"].includes(key))
      throw new Error("Wait for the current Git operation to finish.");
    if ((key === "createSuite" || key === "createCollection") &&
        (active || starting || recording || recordingStart || android || androidStart || windowsSpy || checkingReadiness))
      throw new Error("Finish the active run or inspection before saving a suite or collection.");
    return Reflect.apply(handle, undefined, args);
  });
}

function createWindow() {
  window = new BrowserWindow({
    width: 1390, height: 920, minWidth: 980, minHeight: 680, backgroundColor: "#10151c",
    title: "Automation Studio",
    webPreferences: { preload: join(output, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", event => event.preventDefault());
  window.webContents.on("will-frame-navigate", event => event.preventDefault());
  window.on("closed", () => { window = undefined; cancelRun(); void discardRecording(); void discardAndroid().catch(() => undefined); void closeWindows().catch(() => undefined); });
  void window.loadURL(homepage);
}

app.whenReady().then(() => {
  const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'";
  protocol.handle("studio", async request => {
    const location = new URL(request.url);
    const asset = location.pathname.slice(1);
    if (request.method !== "GET" || location.host !== "app" || !/^(?:index\.html|[a-zA-Z0-9_-]+\.(?:js|css|ttf))$/.test(asset)) {
      return new Response("Not found", { status: 404 });
    }
    const file = await net.fetch(pathToFileURL(join(output, "assets", asset)).href);
    const headers = new Headers(file.headers);
    headers.set("Content-Security-Policy", csp);
    return new Response(file.body, { status: file.status, headers });
  });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  bind("openSample", async sample => workspace.openProject(join(root, "fixtures", sample === "android" || sample === "windows" ? sample : "profile"), true));
  bind("gitStatus", () => workspace.gitStatus());
  bind("refreshProject", () => workspace.refreshProject());
  bind("changeGit", async action => {
    if (active || starting || recording || recordingStart || android || androidStart || windowsSpy || checkingReadiness)
      throw new Error("Finish the active run or inspection before changing Git state.");
    changingGit = true;
    try { return await workspace.changeGit(action); } finally { changingGit = false; }
  });
  bind("readiness", async request => {
    if (active || starting || recording || recordingStart || android || androidStart || windowsSpy)
      throw new Error("Finish the current test, recording or inspection before checking readiness.");
    checkingReadiness = true;
    try { return await workspace.readiness(request); } finally { checkingReadiness = false; }
  });
  bind("inspectWindows", async profile => {
    if (active || starting || recording || recordingStart || android || androidStart) throw new Error("Finish playback or recording before opening Windows Object Spy.");
    if (windowsSpy) throw new Error("Windows Object Spy is already open.");
    windowsSpy = workspace.startWindowsSpy(profile);
    try { return await (await windowsSpy).inspect(); } catch (error) { await closeWindows().catch(() => undefined); throw error; }
  });
  bind("refreshWindows", async () => (await activeWindows()).inspect());
  bind("clickWindows", async (snapshot, index) => (await activeWindows()).click(snapshot, index));
  bind("saveWindowsObject", async (snapshot, index, id) => {
    const locator = await (await activeWindows()).locator(snapshot, index);
    return workspace.saveSetting("object", id, { platform: "windows", ...locator }, null);
  });
  bind("closeWindows", closeWindows);
  bind("startAndroid", async profile => {
    if (android || androidStart || recording || recordingStart || active || starting) throw new Error("Finish the active test or recording first.");
    const pending = { cancelled: false };
    androidStart = pending;
    let opened: AndroidRecording | undefined;
    try {
      const target = workspace.recordTarget({ profile, browser: "chromium", path: "/" });
      opened = await AndroidRecording.start(target.root, profile, target.demo);
      const view = await opened.inspect();
      if (pending.cancelled) throw new Error("Android Spy was closed.");
      android = opened;
      return view;
    } catch (error) { await opened?.close(); throw error; }
    finally { androidStart = undefined; }
  });
  bind("inspectAndroid", () => activeAndroid().inspect());
  bind("androidAction", action => activeAndroid().perform(action));
  bind("discardAndroid", discardAndroid);
  bind("saveAndroid", async name => {
    const saved = await activeAndroid().save(name);
    let cleanupIssue: string | undefined;
    try { await discardAndroid(); } catch { cleanupIssue = "The recording was saved, but Appium could not close the session."; }
    return { saved, project: await workspace.refreshProject(), cleanupIssue };
  });
  bind("newProject", async (name, baseUrl) => {
    if (!window) return null;
    const picked = await dialog.showOpenDialog(window, { properties: ["openDirectory"], title: "Choose the parent folder for the new project" });
    return picked.canceled || !picked.filePaths[0] ? null : workspace.newProject(picked.filePaths[0], name, baseUrl);
  });
  bind("newCase", name => workspace.newCase(name));
  bind("openSetting", (kind, id) => workspace.openSetting(kind, id));
  bind("saveSetting", (kind, id, value, revision) => workspace.saveSetting(kind, id, value, revision));
  bind("objectUses", id => workspace.objectUses(id));
  bind("showReport", async id => { shell.showItemInFolder(await workspace.reportHtml(id)); });
  bind("openHistory", async () => {
    if (await shell.openPath(await workspace.historyReport())) throw new Error("Could not open the local run history in your browser.");
  });
  bind("previewObject", (profile, browser, path, value) => workspace.previewObject(profile, browser, path, value));
  bind("chooseProject", async () => {
    if (!window) return null;
    const picked = await dialog.showOpenDialog(window, { properties: ["openDirectory"], title: "Open an Automation Studio project" });
    return picked.canceled || !picked.filePaths[0] ? null : workspace.openProject(picked.filePaths[0]);
  });
  bind("openCase", id => workspace.openCase(id));
  bind("saveCase", (id, source, revision) => workspace.saveCase(id, source, revision));
  bind("analyze", async source => analyzeScript(source));
  bind("edit", (source, revision, edit) => workspace.edit(source, revision, edit));
  bind("listGroups", () => workspace.listGroups());
  bind("listDataFiles", () => workspace.listDataFiles());
  bind("dataColumns", file => workspace.dataColumns(file));
  bind("createSuite", input => workspace.createSuite(input));
  bind("createCollection", input => workspace.createCollection(input));
  bind("runGroup", request => startRun(() => workspace.groupTarget(request), target => execute(target)));
  bind("run", request => startRun(() => workspace.runTarget(request), target => execute(target)));
  bind("cancel", async () => { cancelRun(); });
  bind("startRecording", async request => {
    if (recording || recordingStart || active || starting) throw new Error("Finish the active test or recording first.");
    const pending = { cancelled: false };
    recordingStart = pending;
    try {
      const session = await RecordingSession.start(workspace.recordTarget(request));
      if (pending.cancelled) await session.discard();
      else recording = session;
    } finally { recordingStart = undefined; }
  });
  bind("pauseRecording", paused => activeRecording().pause(paused));
  bind("addRecordingCheck", expected => activeRecording().pickExpectedValue(expected));
  bind("saveRecording", async name => {
    const current = activeRecording();
    const saved = await current.save(name);
    if (recording === current) recording = undefined;
    return { saved, test: await workspace.openCase(saved.id) };
  });
  bind("discardRecording", discardRecording);
  createWindow();
  app.on("activate", () => { if (!window) createWindow(); });
}).catch(error => { console.error(error); app.exit(1); });

app.on("window-all-closed", () => {
  if (active) active.child.kill();
  if (process.platform !== "darwin") void closeWindows().catch(() => undefined).finally(() => app.quit());
});
