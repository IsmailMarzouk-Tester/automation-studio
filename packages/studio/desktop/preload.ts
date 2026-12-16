import { contextBridge, ipcRenderer } from "electron";
import { channels } from "./contract.ts";
import type { StudioBridge } from "./contract.ts";
import type { StepProgress } from "../../core/model.ts";

const bridge: StudioBridge = {
  onStep: listener => {
    const receive = (_event: Electron.IpcRendererEvent, progress: StepProgress) => listener(progress);
    ipcRenderer.on(channels.onStep, receive);
    return () => { ipcRenderer.removeListener(channels.onStep, receive); };
  },
  newProject: (name, baseUrl) => ipcRenderer.invoke(channels.newProject, name, baseUrl),
  newCase: name => ipcRenderer.invoke(channels.newCase, name),
  gitStatus: () => ipcRenderer.invoke(channels.gitStatus),
  changeGit: action => ipcRenderer.invoke(channels.changeGit, action),
  refreshProject: () => ipcRenderer.invoke(channels.refreshProject),
  readiness: request => ipcRenderer.invoke(channels.readiness, request),
  openSetting: (kind, id) => ipcRenderer.invoke(channels.openSetting, kind, id),
  saveSetting: (kind, id, value, revision) => ipcRenderer.invoke(channels.saveSetting, kind, id, value, revision),
  objectUses: id => ipcRenderer.invoke(channels.objectUses, id),
  previewObject: (profile, browser, path, value) => ipcRenderer.invoke(channels.previewObject, profile, browser, path, value),
  openSample: sample => ipcRenderer.invoke(channels.openSample, sample),
  startAndroid: profile => ipcRenderer.invoke(channels.startAndroid, profile),
  refreshWindows: () => ipcRenderer.invoke(channels.refreshWindows),
  clickWindows: (snapshot, index) => ipcRenderer.invoke(channels.clickWindows, snapshot, index),
  saveWindowsObject: (snapshot, index, id) => ipcRenderer.invoke(channels.saveWindowsObject, snapshot, index, id),
  closeWindows: () => ipcRenderer.invoke(channels.closeWindows),
  inspectWindows: profile => ipcRenderer.invoke(channels.inspectWindows, profile),
  inspectAndroid: () => ipcRenderer.invoke(channels.inspectAndroid),
  androidAction: action => ipcRenderer.invoke(channels.androidAction, action),
  saveAndroid: name => ipcRenderer.invoke(channels.saveAndroid, name),
  discardAndroid: () => ipcRenderer.invoke(channels.discardAndroid),
  chooseProject: () => ipcRenderer.invoke(channels.chooseProject),
  openCase: id => ipcRenderer.invoke(channels.openCase, id),
  saveCase: (id, source, revision) => ipcRenderer.invoke(channels.saveCase, id, source, revision),
  analyze: source => ipcRenderer.invoke(channels.analyze, source),
  edit: (source, revision, edit) => ipcRenderer.invoke(channels.edit, source, revision, edit),
  run: request => ipcRenderer.invoke(channels.run, request),
  listGroups: () => ipcRenderer.invoke(channels.listGroups),
  listDataFiles: () => ipcRenderer.invoke(channels.listDataFiles),
  dataColumns: file => ipcRenderer.invoke(channels.dataColumns, file),
  createSuite: input => ipcRenderer.invoke(channels.createSuite, input),
  createCollection: input => ipcRenderer.invoke(channels.createCollection, input),
  runGroup: request => ipcRenderer.invoke(channels.runGroup, request),
  cancel: () => ipcRenderer.invoke(channels.cancel),
  showReport: id => ipcRenderer.invoke(channels.showReport, id),
  openHistory: () => ipcRenderer.invoke(channels.openHistory),
  startRecording: request => ipcRenderer.invoke(channels.startRecording, request),
  pauseRecording: paused => ipcRenderer.invoke(channels.pauseRecording, paused),
  addRecordingCheck: expected => ipcRenderer.invoke(channels.addRecordingCheck, expected),
  saveRecording: name => ipcRenderer.invoke(channels.saveRecording, name),
  discardRecording: () => ipcRenderer.invoke(channels.discardRecording)
};
contextBridge.exposeInMainWorld("studio", bridge);
