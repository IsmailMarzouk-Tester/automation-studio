import type { StepProgress } from "../../core/model.ts";
import type { StudioResult } from "../run-case.ts";
import type { GroupRequest, GroupResult } from "../run-group.ts";
import type { Edit, RecordRequest, RunRequest, StudioSession } from "../session.ts";
import type { RecordingSession } from "../recording-session.ts";
import type { ScriptView } from "../script-view.ts";
import type { AndroidRecording } from "../android-recording.ts";

export type StudioBridge = {
  onStep(listener: (progress: StepProgress) => void): () => void;
  newProject(name: string, baseUrl: string): Promise<Awaited<ReturnType<StudioSession["newProject"]>> | null>;
  newCase(name: string): ReturnType<StudioSession["newCase"]>;
  gitStatus: StudioSession["gitStatus"];
  changeGit: StudioSession["changeGit"];
  refreshProject: StudioSession["refreshProject"];
  readiness: StudioSession["readiness"];
  openSetting: StudioSession["openSetting"];
  saveSetting: StudioSession["saveSetting"];
  objectUses: StudioSession["objectUses"];
  previewObject: StudioSession["previewObject"];
  openSample(sample?: "profile" | "android" | "windows"): ReturnType<StudioSession["openProject"]>;
  startAndroid(profile: string): ReturnType<AndroidRecording["inspect"]>;
  inspectWindows(profile: string): Promise<import("../../engine-desktop/spy.ts").WindowsView>;
  refreshWindows(): ReturnType<StudioBridge["inspectWindows"]>;
  clickWindows(snapshot: string, index: number): ReturnType<StudioBridge["inspectWindows"]>;
  saveWindowsObject(snapshot: string, index: number, name: string): ReturnType<StudioSession["saveSetting"]>;
  closeWindows(): Promise<void>;
  inspectAndroid(): ReturnType<AndroidRecording["inspect"]>;
  androidAction: AndroidRecording["perform"];
  saveAndroid(name: string): Promise<{ saved: Awaited<ReturnType<AndroidRecording["save"]>>; project: Awaited<ReturnType<StudioSession["openProject"]>>; cleanupIssue?: string }>;
  discardAndroid(): Promise<void>;
  chooseProject(): Promise<Awaited<ReturnType<StudioSession["openProject"]>> | null>;
  openCase(id: string): ReturnType<StudioSession["openCase"]>;
  saveCase(id: string, source: string, revision: string): ReturnType<StudioSession["saveCase"]>;
  analyze(source: string): Promise<ScriptView>;
  edit(source: string, revision: string, edit: Edit): ReturnType<StudioSession["edit"]>;
  run(request: RunRequest): Promise<StudioResult | null>;
  listGroups: StudioSession["listGroups"];
  listDataFiles: StudioSession["listDataFiles"];
  dataColumns: StudioSession["dataColumns"];
  createSuite: StudioSession["createSuite"];
  createCollection: StudioSession["createCollection"];
  runGroup(request: GroupRequest): Promise<GroupResult | null>;
  showReport(id: string): Promise<void>;
  openHistory(): Promise<void>;
  cancel(): Promise<void>;
  startRecording(request: RecordRequest): Promise<void>;
  pauseRecording(paused: boolean): Promise<void>;
  addRecordingCheck(expected: string): Promise<boolean>;
  saveRecording(name: string): Promise<{
    saved: Awaited<ReturnType<RecordingSession["save"]>>;
    test: Awaited<ReturnType<StudioSession["openCase"]>>;
  }>;
  discardRecording(): Promise<void>;
};

export const channels = {
  onStep: "studio:step-progress",
  startAndroid: "studio:android-start",
  inspectWindows: "studio:windows-inspect",
  refreshWindows: "studio:windows-refresh",
  clickWindows: "studio:windows-click",
  saveWindowsObject: "studio:windows-save-object",
  closeWindows: "studio:windows-close",
  inspectAndroid: "studio:android-inspect",
  androidAction: "studio:android-action",
  saveAndroid: "studio:android-save",
  discardAndroid: "studio:android-discard",
  newProject: "studio:new-project",
  newCase: "studio:new-case",
  gitStatus: "studio:git-status",
  changeGit: "studio:git-change",
  refreshProject: "studio:refresh-project",
  readiness: "studio:readiness",
  openSetting: "studio:open-setting",
  saveSetting: "studio:save-setting",
  objectUses: "studio:object-uses",
  previewObject: "studio:preview-object",
  openSample: "studio:open-sample",
  chooseProject: "studio:choose-project",
  openCase: "studio:open-case",
  saveCase: "studio:save-case",
  analyze: "studio:analyze",
  edit: "studio:edit",
  run: "studio:run",
  listGroups: "studio:list-groups",
  listDataFiles: "studio:list-data-files",
  dataColumns: "studio:data-columns",
  createSuite: "studio:create-suite",
  createCollection: "studio:create-collection",
  runGroup: "studio:run-group",
  cancel: "studio:cancel",
  showReport: "studio:show-report",
  openHistory: "studio:open-history",
  startRecording: "studio:record-start",
  pauseRecording: "studio:record-pause",
  addRecordingCheck: "studio:record-check",
  saveRecording: "studio:record-save",
  discardRecording: "studio:record-discard"
} as const satisfies Record<keyof StudioBridge, string>;
