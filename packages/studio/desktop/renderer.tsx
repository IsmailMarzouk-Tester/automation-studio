import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import * as monaco from "monaco-editor";
import type { StepProgress } from "../../core/model.ts";
import type { StudioResult as Result } from "../run-case.ts";
import type { BrowserName } from "../../engine-web/browser.ts";
import type { Edit } from "../session.ts";
import type { ArgumentValue, ScriptRow, ScriptView, StepWrapper, VariableValue } from "../script-view.ts";
import { signatures, acceptsTextInput, isKeyword, usesTestObject } from "../keyword-signatures.ts";
import type { SettingFile, SettingKind } from "../project-settings.ts";
import { SettingDialog } from "./setting-dialog.tsx";
import { LocatorReviewDialog } from "./locator-review-dialog.tsx";
import { canReviewLocator } from "../locator-review.ts";
import { GitDialog } from "./git-dialog.tsx";
import { GroupDialog } from "./group-dialog.tsx";
import type { GitState } from "../git.ts";
import { ReadinessDialog } from "./readiness-dialog.tsx";
import { WindowsDialog } from "./windows-dialog.tsx";
import { AndroidDialog } from "./android-dialog.tsx";
import { reopenBuffer, untouched } from "../editor-tabs.ts";
import type { CaseBuffer } from "../editor-tabs.ts";
import type { StudioBridge } from "./contract.ts";
import "./studio.css";

declare global {
  interface Window { studio: StudioBridge }
}
self.MonacoEnvironment = {
  getWorker(_moduleId: string, label: string) {
    const file = label === "typescript" || label === "javascript" ? "ts-worker.js" : "editor-worker.js";
    return new Worker(new URL(file, import.meta.url), { type: "module" });
  }
};

type Workspace = Awaited<ReturnType<StudioBridge["openSample"]>>;
type Draft = Awaited<ReturnType<StudioBridge["openCase"]>>;
type ManualKeyword = Extract<ScriptRow, { kind: "keyword" }>;

const api = window.studio;
declare const STUDIO_AUTHOR_TYPES: string;
declare const STUDIO_AUTHOR_TYPES_V1: string;
declare const STUDIO_AUTHOR_TYPES_V2: string;
declare const STUDIO_AUTHOR_TYPES_V3: string;
declare const STUDIO_AUTHOR_TYPES_V4: string;
declare const STUDIO_AUTHOR_TYPES_V5: string;
declare const STUDIO_AUTHOR_TYPES_V6: string;
declare const STUDIO_AUTHOR_TYPES_V7: string;
const editorUri = (path: string) => monaco.Uri.from({ scheme: "file", path: "/studio-project/" + path });
monaco.languages.typescript.typescriptDefaults.addExtraLib(STUDIO_AUTHOR_TYPES_V1, editorUri("Include/studio/test-api-v1.d.ts").toString());
monaco.languages.typescript.typescriptDefaults.addExtraLib(STUDIO_AUTHOR_TYPES_V2, editorUri("Include/studio/test-api-v2.d.ts").toString());
monaco.languages.typescript.typescriptDefaults.addExtraLib(STUDIO_AUTHOR_TYPES_V3, editorUri("Include/studio/test-api-v3.d.ts").toString());
monaco.languages.typescript.typescriptDefaults.addExtraLib(STUDIO_AUTHOR_TYPES_V4, editorUri("Include/studio/test-api-v4.d.ts").toString());
monaco.languages.typescript.typescriptDefaults.addExtraLib(STUDIO_AUTHOR_TYPES_V5, editorUri("Include/studio/test-api-v5.d.ts").toString());
monaco.languages.typescript.typescriptDefaults.addExtraLib(STUDIO_AUTHOR_TYPES_V6, editorUri("Include/studio/test-api-v6.d.ts").toString());
monaco.languages.typescript.typescriptDefaults.addExtraLib(STUDIO_AUTHOR_TYPES_V7, editorUri("Include/studio/test-api-v7.d.ts").toString());
monaco.languages.typescript.typescriptDefaults.addExtraLib(STUDIO_AUTHOR_TYPES, editorUri("Include/studio/test-api-v8.d.ts").toString());
const browserOptions: [BrowserName, string][] = [
  ["chromium", "Chromium"], ["chrome", "Google Chrome"], ["msedge", "Microsoft Edge"],
  ["firefox", "Firefox"], ["webkit", "WebKit"]
];

function label(name: string) {
  const text = name.replace(/([a-z])([A-Z])/g, "$1 $2");
  return text[0].toUpperCase() + text.slice(1);
}

function fileName(id: string) {
  return id.split("/").at(-1)!.replace(/\.ts$/, "");
}

function ScriptEditor({ id, source, update, busy }: { id: string; source: string; update: (source: string) => void; busy: boolean }) {
  const element = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const callback = useRef(update);
  const syncing = useRef(false);
  callback.current = update;

  useEffect(() => {
    if (!element.current) return;
    const model = monaco.editor.createModel(source, "typescript", editorUri("Test Cases/" + id));
    const created = monaco.editor.create(element.current, {
      model, theme: "vs-dark", automaticLayout: true,
      minimap: { enabled: false }, fontSize: 14, tabSize: 2, ariaLabel: "TypeScript test script",
      scrollBeyondLastLine: false, padding: { top: 16, bottom: 16 }
    });
    editor.current = created;
    const listener = created.onDidChangeModelContent(() => {
      if (!syncing.current) callback.current(created.getValue(undefined, true));
    });
    return () => { listener.dispose(); created.dispose(); model.dispose(); editor.current = null; };
  }, [id]);

  useEffect(() => {
    const opened = editor.current;
    if (!opened || opened.getValue(undefined, true) === source) return;
    syncing.current = true;
    try { opened.setValue(source); } finally { syncing.current = false; }
  }, [source]);
  useEffect(() => { editor.current?.updateOptions({ readOnly: busy }); }, [busy]);
  return <div className="source" ref={element} />;
}

const defaultArgument = (type: string) => type === "number" ? 0 : "";

function argumentLabel(name: string, index: number) {
  if (usesTestObject(name) && index === 0) return "Object repository ID";
  if (name.endsWith("Count") && name.startsWith("verify")) return "Expected count";
  if (/^verifyOption.+ByLabel$/.test(name)) return "Option label";
  if (/^verifyOption.+ByValue$/.test(name)) return "Option value";
  if (name === "verifyTagName") return "HTML tag";
  if (name === "getCssValue" || name === "verifyCssValue") return index === 1 ? "CSS property" : "Expected computed value";
  if (name === "verifyViewportSize" || name === "setViewportSize") return index === 0 ? "Width (px)" : "Height (px)";
  if (name === "switchToWindowUrl") return "Path from profile URL";
  if (/^verify(?:Title|Value|Url)(?:Not)?Contains$/.test(name)) return "Text fragment";
  if (name === "verifyTextContains" || name === "verifyTextNotContains") return "Text fragment";
  if (name === "verifyElementHasAttribute" || name === "verifyElementNotHasAttribute") return "Attribute name";
  if (name.startsWith("windows.")) return index === 0 ? "Windows object ID" : name === "windows.verifyText" ? "Expected text" : "Text to enter";
  if (name.startsWith("mobile.")) return index === 0 ? "Android object ID" : name === "mobile.verifyText" ? "Expected text" : "Text to enter";
  if (name === "ws.sendRequest") return ["Request object ID", "Input variables (JSON)"][index];
  if (name === "ws.verifyStatusCode") return "Expected HTTP status";
  if (name === "ws.verifyHeader") return ["Header name", "Expected value"][index];
  if (name === "ws.verifyJsonValue") return ["JSON path", "Expected value"][index];
  if (name === "ws.verifySchema") return "Response schema ID";
  if (name === "ws.extractValue") return ["JSON path", "Save to variable"][index];
  if (name === "callTestCase") return ["Test case path", "Input variables (JSON)"][index];
  if (name === "callKeyword") return ["Custom keyword", "Input variables (JSON)"][index];
  if (acceptsTextInput(name, index)) return name.startsWith("verify") ? "Expected value" : name.startsWith("select") ? "Option" : "Text to enter";
  return `Argument ${index + 1}`;
}

function argumentList(name: string, index: number) {
  if (index !== 0) return;
  if (usesTestObject(name)) return "object-ids";
  if (name.startsWith("windows.")) return "windows-object-ids";
  if (name.startsWith("mobile.") && name !== "mobile.back") return "android-object-ids";
  if (name === "ws.sendRequest") return "request-ids";
  if (name === "ws.verifySchema") return "schema-ids";
}

function ArgumentField({ name, index, value, busy, update }: {
  name: string; index: number; value: ArgumentValue; busy: boolean; update(value: ArgumentValue): void;
}) {
  const title = name.startsWith("custom:") ? "Input variables (JSON)" : argumentLabel(name, index);
  const scalar = isKeyword(name) && signatures[name][index] === "scalar";
  return <>
    {acceptsTextInput(name, index) && <label><span>Value source</span>
      <select disabled={busy} value={value && typeof value === "object" ? "input" : "literal"}
        onChange={e => update(e.currentTarget.value === "input" ? { input: "" } : "")}>
        <option value="literal">Fixed text</option>
        <option value="input">Test input</option>
      </select></label>}
    {scalar && <label><span>{title} type</span>
      <select disabled={busy} value={value === null ? "null" : typeof value} onChange={e => {
        const type = e.currentTarget.value;
        update(type === "null" ? null : type === "boolean" ? false : type === "number" ? 0 : "");
      }}>
        <option value="string">Text</option><option value="number">Number</option>
        <option value="boolean">Boolean</option><option value="null">Null</option>
      </select></label>}
    {value !== null && typeof value === "object" ? <label><span>Input name</span>
      <input disabled={busy} required pattern="[A-Za-z_][A-Za-z0-9_]*" placeholder="displayName" value={value.input}
        onChange={e => update({ input: e.currentTarget.value })} /></label> :
      value !== null && <label><span>{title}</span>
      {typeof value === "boolean" ? <select disabled={busy} value={String(value)} onChange={e => update(e.currentTarget.value === "true")}>
        <option value="false">False</option><option value="true">True</option>
      </select> : <input disabled={busy} list={argumentList(name, index)} type={typeof value === "number" ? "number" : "text"}
        step={typeof value === "number" ? "any" : undefined} required={typeof value === "number"}
        value={typeof value === "number" && !Number.isFinite(value) ? "" : value}
        onChange={e => update(typeof value === "number" ? e.currentTarget.valueAsNumber : e.currentTarget.value)} />}
    </label>}
  </>;
}

function StepDetails({ row, index, canMoveUp, canMoveDown, busy, edit }: {
  row: ManualKeyword; index: number; canMoveUp: boolean; canMoveDown: boolean; busy: boolean; edit: (change: Edit) => Promise<void>;
}) {
  const [values, setValues] = useState(row.arguments.map(argument => argument.value));
  const [wrapper, setWrapper] = useState<StepWrapper>({ kind: "if", condition: "" });
  const changed = values.some((value, argument) => value !== row.arguments[argument].value);
  return <section className="details" aria-label="Selected step">
    <div className="section-heading"><h3>{label(row.name)}</h3><code>{row.name}</code></div>
    {row.arguments.length === 0 && <p>No arguments.</p>}
    <form onSubmit={event => {
      event.preventDefault();
      if (changed) void edit({ kind: "update", row: index, values });
    }}>
      {values.map((value, at) => <ArgumentField key={at} name={row.name} index={at} value={value} busy={busy}
        update={next => setValues(items => items.map((item, i) => i === at ? next : item))} />)}
      <div className="actions">
        {row.arguments.length > 0 && <button type="submit" disabled={busy || !changed}>Apply edits</button>}
        <button type="button" disabled={busy || !canMoveUp} onClick={() => void edit({ kind: "move", from: index, to: index - 1 })}>Move up</button>
        <button type="button" disabled={busy || !canMoveDown} onClick={() => void edit({ kind: "move", from: index, to: index + 1 })}>Move down</button>
        <button className="danger" type="button" disabled={busy} onClick={() => void edit({ kind: "remove", row: index })}>Remove</button>
      </div>
    </form>
    <details>
      <summary>Wrap step</summary>
      <form onSubmit={event => { event.preventDefault(); void edit({ kind: "wrap", row: index, wrapper }); }}>
        <label><span>Control flow</span>
          <select value={wrapper.kind} disabled={busy} onChange={event => {
            const kind = event.currentTarget.value;
            if (kind === "if") setWrapper({ kind, condition: "" });
            if (kind === "repeat") setWrapper({ kind, times: 2 });
            if (kind === "try") setWrapper({ kind });
          }}>
            <option value="if">If</option><option value="repeat">Repeat</option><option value="try">Try / finally</option>
          </select>
        </label>
        {wrapper.kind === "if" && <label><span>Boolean variable</span>
          <input value={wrapper.condition} placeholder="vars.enabled" disabled={busy} required
            onChange={event => setWrapper({ kind: "if", condition: event.currentTarget.value.trim() })} />
        </label>}
        {wrapper.kind === "repeat" && <label><span>Repeat count</span>
          <input type="number" min={1} max={1000} value={wrapper.times} disabled={busy} required
            onChange={event => setWrapper({ kind: "repeat", times: Number(event.currentTarget.value) })} />
        </label>}
        <button className="secondary" disabled={busy}>Wrap selected step</button>
      </form>
    </details>
  </section>;
}

function AddStep({ total, selected, row, keywords, busy, edit }: {
  total: number; selected: number; row?: ScriptRow; keywords: string[]; busy: boolean; edit: (change: Edit) => Promise<void>;
}) {
  const [name, setName] = useState("click");
  const [args, setArgs] = useState<ArgumentValue[]>([""]);
  const [placement, setPlacement] = useState("end");
  const custom = name.startsWith("custom:");
  const canInsertAtSelection = row && (row.kind !== "block" || row.closes);
  const nearSelection = canInsertAtSelection && placement === "selected";
  return <details className="details add-step">
    <summary>Add step</summary>
    <form onSubmit={event => {
      event.preventDefault();
      void edit({ kind: "insert", before: nearSelection ? selected : total, name: custom ? "callKeyword" : name,
        args: custom ? [name.slice("custom:".length), ...args] : args });
    }}>
      {canInsertAtSelection && <label><span>Placement</span>
        <select disabled={busy} value={placement} onChange={event => setPlacement(event.currentTarget.value)}>
          <option value="end">End of test</option>
          <option value="selected">{row.kind === "block" ? `End of ${row.label.toLowerCase()} block` : "Before selected step"}</option>
        </select>
      </label>}
      <label><span>Keyword</span>
        <select value={name} disabled={busy} onChange={event => {
          const selected = event.currentTarget.value;
          if (selected.startsWith("custom:")) {
            setName(selected);
            setArgs(["{}"]);
            return;
          }
          if (!isKeyword(selected)) return;
          setName(selected);
          setArgs(selected === "callTestCase" || selected === "ws.sendRequest" ? ["", "{}"] :
            selected === "ws.verifyStatusCode" ? [200] : signatures[selected].map(defaultArgument));
        }}>
          <optgroup label="Built-in keywords">
            {Object.keys(signatures).filter(method => method !== "callKeyword" && !method.includes(".")).sort()
              .map(method => <option key={method} value={method}>{label(method)}</option>)}
          </optgroup>
          <optgroup label="Web services">
            {Object.keys(signatures).filter(method => method.startsWith("ws.")).sort()
              .map(method => <option key={method} value={method}>{label(method.slice(3))}</option>)}
          </optgroup>
          <optgroup label="Windows desktop">{Object.keys(signatures).filter(method => method.startsWith("windows.")).map(method => <option key={method} value={method}>{label(method.slice(8))}</option>)}</optgroup>
          <optgroup label="Android">
            {Object.keys(signatures).filter(method => method.startsWith("mobile.")).sort()
              .map(method => <option key={method} value={method}>{label(method.slice(7))}</option>)}
          </optgroup>
          {keywords.length > 0 && <optgroup label="Project keywords">
            {keywords.map(keyword => <option key={keyword} value={"custom:" + keyword}>{label(keyword)}</option>)}
          </optgroup>}
        </select>
      </label>
      {args.map((value, index) => <ArgumentField key={index} name={name} index={index} value={value} busy={busy}
        update={next => setArgs(items => items.map((item, at) => at === index ? next : item))} />)}
      <button className="secondary" disabled={busy}>Add to test</button>
    </form>
  </details>;
}

function VariableInput({ value, busy, setValue }: { value: VariableValue; busy: boolean; setValue: (value: VariableValue) => void }) {
  return <label><span>Value</span>{typeof value === "boolean"
    ? <select value={String(value)} disabled={busy} onChange={event => setValue(event.currentTarget.value === "true")}>
      <option value="false">False</option><option value="true">True</option>
    </select>
    : <input type={typeof value === "number" ? "number" : "text"} value={value} disabled={busy} min={0} step="any"
      onChange={event => setValue(typeof value === "number" ? Number(event.currentTarget.value) : event.currentTarget.value)} />}
  </label>;
}

function VariableDetails({ row, index, busy, edit }: {
  row: Extract<ScriptRow, { kind: "variable" }>; index: number; busy: boolean; edit: (change: Edit) => Promise<void>;
}) {
  const [value, setValue] = useState(row.initial.value);
  return <form aria-label="Selected variable" className="details" onSubmit={event => {
    event.preventDefault();
    void edit({ kind: "updateVariable", row: index, value });
  }}>
    <h3>{row.name}</h3>
    <VariableInput value={value} busy={busy} setValue={setValue} />
    <button disabled={busy || value === row.initial.value}>Apply edits</button>
  </form>;
}

function AddVariable({ busy, edit }: { busy: boolean; edit: (change: Edit) => Promise<void> }) {
  const [name, setName] = useState("");
  const [value, setValue] = useState<VariableValue>(false);
  return <details className="details add-step">
    <summary>Add local variable</summary>
    <form onSubmit={event => { event.preventDefault(); void edit({ kind: "insertVariable", name, value }); }}>
      <label><span>Name</span><input value={name} required disabled={busy} onChange={event => setName(event.currentTarget.value.trim())} /></label>
      <label><span>Type</span>
        <select value={typeof value} disabled={busy} onChange={event => {
          const type = event.currentTarget.value;
          setValue(type === "boolean" ? false : defaultArgument(type));
        }}>
          <option value="boolean">Boolean</option><option value="number">Number</option><option value="string">Text</option>
        </select>
      </label>
      <VariableInput value={value} busy={busy} setValue={setValue} />
      <button disabled={busy}>Add to test</button>
    </form>
  </details>;
}

function RunReport({ result, running, progress }: { result: Result | null; running: boolean; progress: StepProgress[] }) {
  const [reviewIndex, setReviewIndex] = useState<number | null>(null);
  const [applied, setApplied] = useState<number[]>([]);
  const [reportIssue, setReportIssue] = useState("");
  if (running) return <div className="report"><h3 role="status">Running test</h3>
    {progress.length === 0 ? <p>Starting the test worker…</p> : <ol aria-label="Live steps" start={progress[0].index + 1}>{progress.map(event =>
      <li key={event.index}><div className="report-step"><span className={"result-" + event.status}>{label(event.status)}</span>
        <span>{label(event.action)}</span>{event.status !== "running" && <small>{event.durationMs} ms</small>}</div></li>)}</ol>}
  </div>;
  if (!result) return <div className="run-empty">
    <h3>No test result</h3>
    <p>Run a saved test to see its outcome and the checks performed.</p>
  </div>;
  return <div className="report">
    <div className="result-header"><strong className={"result-" + result.outcome}>{label(result.outcome)}</strong>
      <span>{result.steps.length} steps <span aria-hidden="true">·</span> {result.browser}</span></div>
    {result.reason && <p>{result.reason}</p>}
    {result.reportSaved && <button onClick={() => void api.showReport(result.id).catch(error =>
      setReportIssue(error instanceof Error ? error.message : String(error)))}>Show report in folder</button>}
    {result.reportSaved === false && <p role="alert">Could not save this report. Check free space and write access to the project's Reports folder.</p>}
    {reportIssue && <p role="alert">{reportIssue}</p>}
    {result.windows && <p>Windows desktop · {result.windows === "fixture" ? "Simulated sample" : "Appium target"}</p>}
    {result.android && <p>Android · {result.android === "fixture" ? "Simulated sample" : "Appium target"}</p>}
    {result.evidence?.files.filter(file => file.startsWith("step-")).map(file =>
      <p key={file}>Screenshot <code>Reports/evidence/{result.id}/{file}</code></p>)}
    {result.evidence?.issues.map(issue => <p key={issue}>{issue}</p>)}
    {!!result.listeners?.length && <ul aria-label="Test listeners">
      {result.listeners.map((event, index) => <li key={index}>
        <strong>{label(event.phase)}</strong> {event.listener} <span className={"result-" + event.outcome}>{label(event.outcome)}</span>
        {event.reason && <p>{event.reason}</p>}
      </li>)}
    </ul>}
    <ol>
      {result.steps.map((step, index) => <li key={index}>
        <div className="report-step"><span className={"result-" + step.status} aria-label={step.status}>{step.status === "passed" ? "✓" : "×"}</span>
          <span>{label(step.action)}</span><small>{step.durationMs} ms</small></div>
        {step.target && <code>{step.target}</code>}
        {!!step.casePath?.length && <small className="hint">{step.casePath.join(" → ")}</small>}
        {!!step.keywordPath?.length && <small className="hint">{step.keywordPath.join(" -> ")}</small>}
        {step.reason && <p>{step.reason}</p>}
        {step.locatorFallback && <dl>
          <dt>Primary locator</dt><dd>{JSON.stringify(step.locatorFallback.primary)}</dd>
          <dt>{step.status === "passed" ? "Locator proposal for review" : "Fallback used"}</dt>
          <dd>{JSON.stringify(step.locatorFallback.used)}</dd>
        </dl>}
        {canReviewLocator(step) && (applied.includes(index) ? <p role="status">Locator change applied.</p> :
          <button onClick={() => setReviewIndex(index)}>Review locator change</button>)}
        {step.expected !== undefined && step.status === "failed" && <dl>
          <dt>Expected</dt><dd>{JSON.stringify(step.expected)}</dd>
          <dt>Actual</dt><dd>{step.actual === undefined ? "Unavailable" : JSON.stringify(step.actual)}</dd>
        </dl>}
      </li>)}
    </ol>
    {reviewIndex !== null && <LocatorReviewDialog step={result.steps[reviewIndex]} bridge={api}
      close={() => setReviewIndex(null)} saved={() => {
        setApplied(indices => [...indices, reviewIndex]);
        setReviewIndex(null);
      }} />}
  </div>;
}

function ProjectDialog({ close, create }: { close: () => void; create: (name: string, url: string) => Promise<boolean> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  async function submit() {
    setBusy(true);
    setMessage("");
    try { if (await create(name, url)) close(); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} aria-labelledby="new-project-title" onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <h2 id="new-project-title">New project</h2>
      <label>Project name<input autoFocus required maxLength={100} disabled={busy} value={name} onChange={e => setName(e.target.value)} /></label>
      <label>Application base URL<input required type="url" placeholder="https://qa.example.test" disabled={busy} value={url} onChange={e => setUrl(e.target.value)} /></label>
      <p>The project name becomes a new folder inside the parent folder you choose.</p>
      {message && <p role="alert" className="notice">{message}</p>}
      <div className="actions"><button className="primary" disabled={busy}>Choose parent folder</button>
        <button type="button" disabled={busy} onClick={close}>Cancel</button></div>
    </form>
  </dialog>;
}

function App() {
  const [project, setProject] = useState<Workspace | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [source, setSource] = useState("");
  const [view, setView] = useState<ScriptView | null>(null);
  const [history, setHistory] = useState<{ past: string[]; future: string[] }>({ past: [], future: [] });
  const [mode, setMode] = useState<"manual" | "script">("manual");
  const [selected, setSelected] = useState(0);
  const [profile, setProfile] = useState("");
  const [browser, setBrowser] = useState<BrowserName>("chromium");
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [progress, setProgress] = useState<StepProgress[]>([]);
  useEffect(() => api.onStep(event => setProgress(previous => {
    if (!previous.length || event.index > previous[previous.length - 1].index) return [...previous.slice(-99), event];
    return previous.map(item => item.index === event.index ? event : item);
  })), []);
  const [recording, setRecording] = useState(false);
  const [gitState, setGitState] = useState<GitState>();
  const [groups, setGroups] = useState<Awaited<ReturnType<StudioBridge["listGroups"]>>>();
  const [showReadiness, setShowReadiness] = useState(false);
  const [windowsSpy, setWindowsSpy] = useState<Awaited<ReturnType<StudioBridge["inspectWindows"]>>>();
  const [android, setAndroid] = useState<Awaited<ReturnType<StudioBridge["inspectAndroid"]>>>();
  const [paused, setPaused] = useState(false);
  const [recordPath, setRecordPath] = useState("/");
  const [recordName, setRecordName] = useState("");
  const [expected, setExpected] = useState("");
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [testName, setTestName] = useState("");
  const [setting, setSetting] = useState<{ kind: SettingKind; file?: SettingFile }>();
  const [tabs, setTabs] = useState(new Map<string, CaseBuffer>());
  const changed = draft !== null && draft.source !== source;
  const unsaved = changed || [...tabs].some(([id, tab]) => id !== draft?.id && tab.source !== tab.draft.source);
  const disabled = busy || running;

  function load(next: Draft | null) {
    setDraft(next);
    setSource(next?.source ?? "");
    setView(next?.view ?? null);
    setHistory({ past: [], future: [] });
    setSelected(0);
    setResult(null);
    setMode("manual");
  }

  function currentBuffer(): CaseBuffer | undefined {
    return draft && view ? { draft, source, view, history, selected, mode, result } : undefined;
  }

  function showBuffer(tab: CaseBuffer) {
    setDraft(tab.draft); setSource(tab.source); setView(tab.view); setHistory(tab.history);
    setSelected(tab.selected); setResult(tab.result); setMode(tab.mode);
  }

  function openBuffer(tab: CaseBuffer) {
    const current = currentBuffer();
    setTabs(entries => {
      const next = new Map(entries);
      if (current) next.set(current.draft.id, current);
      return next.set(tab.draft.id, tab);
    });
    showBuffer(tab);
  }

  async function operate(work: () => Promise<void>) {
    if (disabled) return;
    setBusy(true);
    setNotice("");
    try { await work(); } catch (error) { setNotice(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }

  async function activateProject(next: Workspace) {
    setProject(next);
    setProfile(next.firstProfile);
    setTestName("");
    const first = next.cases.includes("Save Profile.ts") ? "Save Profile.ts" : next.cases[0];
    const initial = first ? await api.openCase(first) : null;
    setTabs(initial ? new Map([[initial.id, untouched(initial)]]) : new Map());
    load(initial);
  }

  async function openProject(sample: boolean | "android" | "windows") {
    return operate(async () => {
      if (unsaved) throw new Error("Save or discard changes in the open tabs before switching projects.");
      const next = await (sample ? api.openSample(typeof sample === "string" ? sample : "profile") : api.chooseProject());
      if (!next) return;
      await activateProject(next);
    });
  }

  async function openCase(id: string) {
    if (draft?.id === id) return;
    return operate(async () => {
      openBuffer(await reopenBuffer(id, tabs.get(id), key => api.openCase(key)));
    });
  }

  async function closeTab(id: string) {
    return operate(async () => {
      const current = id === draft?.id ? currentBuffer() : tabs.get(id);
      if (current && current.source !== current.draft.source) throw new Error("Save or discard the edits in this tab before closing it.");
      const remaining = new Map(tabs);
      remaining.delete(id);
      if (id === draft?.id) {
        const previous = [...remaining.keys()].at(-1);
        if (previous) {
          const next = await reopenBuffer(previous, remaining.get(previous), key => api.openCase(key));
          remaining.set(previous, next);
          showBuffer(next);
        } else load(null);
      }
      setTabs(remaining);
    });
  }

  async function changeMode(next: "manual" | "script") {
    return operate(async () => {
      if (next === "manual") {
        const fresh = await api.analyze(source);
        setView(fresh);
        setSelected(index => Math.min(index, Math.max(0, fresh.rows.length - 1)));
      }
      setMode(next);
    });
  }

  async function edit(change: Edit) {
    if (!view) return;
    return operate(async () => {
      const next = await api.edit(source, view.revision, change);
      if (next.source !== source) setHistory(prev => ({ past: [...prev.past.slice(-99), source], future: [] }));
      setSource(next.source);
      setView(next.view);
      setSelected(index => {
        if (change.kind === "move") return change.to;
        if (change.kind === "insertVariable") return next.view.rows.findIndex(row => row.kind === "variable" && row.name === change.name);
        return Math.min(index, Math.max(0, next.view.rows.length - 1));
      });
    });
  }

  async function restore(direction: "undo" | "redo") {
    return operate(async () => {
      const stack = direction === "undo" ? history.past : history.future;
      const next = stack.at(-1);
      if (next === undefined) return;
      const fresh = await api.analyze(next);
      setHistory(direction === "undo"
        ? { past: history.past.slice(0, -1), future: [...history.future, source] }
        : { past: [...history.past, source], future: history.future.slice(0, -1) });
      setSource(next);
      setView(fresh);
      setSelected(index => Math.min(index, Math.max(0, fresh.rows.length - 1)));
    });
  }

  async function save() {
    if (!draft) return;
    return operate(async () => {
      const next = await api.saveCase(draft.id, source, draft.revision);
      setDraft(next);
      setView(next.view);
    });
  }

  async function run() {
    if (!draft || changed || disabled || recording) return;
    setRunning(true);
    setProgress([]);
    setResult(null);
    setNotice("");
    try {
      const next = await api.run({ id: draft.id, revision: draft.revision, profile, browser });
      setResult(next);
      if (!next) setNotice("The run was cancelled.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally { setRunning(false); }
  }

  async function startRecording() {
    return operate(async () => {
      if (changed) throw new Error("Save or discard your edits before starting a recording.");
      await api.startRecording({ profile, browser, path: recordPath });
      setRecording(true);
      setPaused(false);
      setNotice("Recording is open in the selected browser.");
    });
  }

  async function saveRecording() {
    return operate(async () => {
      if (changed) throw new Error("Save or discard your edits before opening the new recording.");
      const { saved, test } = await api.saveRecording(recordName.trim());
      setRecording(false);
      setProject(current => current && ({ ...current, cases: [...current.cases, saved.id].sort() }));
      openBuffer(untouched(test));
      const messages = [saved.draft ? "Recording saved as a draft." : "Recording saved.", ...saved.issues];
      if (saved.requiredSecrets.length) messages.push("Set " + saved.requiredSecrets.join(", ") + " before replay.");
      setNotice(messages.join(" "));
    });
  }

  const row = view?.rows[selected];
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (!draft || disabled || recording || android || windowsSpy || gitState || groups || showReadiness || newProjectOpen || setting || event.isComposing) return;
      const element = event.target instanceof HTMLElement ? event.target : null;
      const input = element?.closest("input,textarea,select,[contenteditable=true]");
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === "s") {
        event.preventDefault();
        if (changed) void save();
      } else if (key === "f5") {
        event.preventDefault();
        if (!changed) void run();
      } else if (mode === "manual" && !input && (event.ctrlKey || event.metaKey) && ["z", "y"].includes(key)) {
        event.preventDefault();
        const redo = key === "y" || event.shiftKey;
        if ((redo ? history.future : history.past).length) void restore(redo ? "redo" : "undo");
      } else if (mode === "manual" && element?.closest(".steps") && view) {
        if (key === "delete" && row?.kind === "keyword") { event.preventDefault(); void edit({ kind: "remove", row: selected }); }
        if (key !== "arrowup" && key !== "arrowdown") return;
        event.preventDefault();
        const to = selected + (key === "arrowup" ? -1 : 1);
        if (!view.rows[to]) return;
        if (event.altKey) {
          if (row?.kind === "keyword" && view.rows[to].kind === "keyword") void edit({ kind: "move", from: selected, to });
        } else {
          setSelected(to);
          element.closest(".steps")?.querySelectorAll<HTMLButtonElement>("li > button")[to]?.focus();
        }
      }
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });
  return <>
    {groups && project && <GroupDialog bridge={api} choices={groups} cases={project.cases} profiles={project.profiles} initialProfile={profile}
      initialBrowser={browser} browsers={browserOptions} unsaved={unsaved} close={() => setGroups(undefined)} />}
    {gitState && project && <GitDialog bridge={api} initial={gitState} unsaved={unsaved} close={() => setGitState(undefined)} pulled={async () => {
      setTabs(new Map()); load(null);
      try { await activateProject(await api.refreshProject()); }
      catch { setGitState(undefined); setProject(null); setNotice("Git updated the files. Reopen the project after checking the pulled project configuration."); }
    }} />}
    {showReadiness && project && <ReadinessDialog bridge={api} profile={profile} browser={browser} demo={project.demo}
      initialTarget={project.windowsObjects.length ? "windows" : project.mobileObjects.length ? "android" : project.requests.length && !project.objects.length ? "api" : "web"}
      close={() => setShowReadiness(false)} />}
    {windowsSpy && <WindowsDialog initial={windowsSpy} bridge={api} close={() => setWindowsSpy(undefined)} saved={id => {
      setProject(current => current && ({ ...current, windowsObjects: [...new Set([...current.windowsObjects, id])].sort() }));
      setWindowsSpy(undefined); setNotice("Saved " + id + ".");
    }} />}
    {android && <AndroidDialog initial={android} bridge={api} close={() => setAndroid(undefined)} saved={async response => {
      setAndroid(undefined);
      setProject(response.project);
      openBuffer(untouched(await api.openCase(response.saved.id)));
      setNotice(response.cleanupIssue ?? (response.saved.draft ? "Android draft saved. Add a verification before use in smoke tests." : "Android test saved."));
    }} />}
    {setting && <SettingDialog kind={setting.kind} file={setting.file} profile={profile} browser={browser} bridge={api}
      close={() => setSetting(undefined)} saved={(kind, id, platform) => {
        const key = kind === "profile" ? "profiles" : platform === "windows" ? "windowsObjects" : platform === "android" ? "mobileObjects" : "objects";
        setProject(current => current && ({ ...current, [key]: [...new Set([...current[key], id])].sort() }));
        setSetting(undefined);
        setNotice("Saved " + id + ".");
      }} />}
    {newProjectOpen && <ProjectDialog close={() => setNewProjectOpen(false)} create={async (name, url) => {
      const next = await api.newProject(name, url);
      if (!next) return false;
      await activateProject(next);
      setNotice("");
      return true;
    }} />}
    <datalist id="request-ids">{project?.requests.map(id => <option key={id} value={id} />)}</datalist>
    <datalist id="schema-ids">{project?.schemas.map(id => <option key={id} value={id} />)}</datalist>
    <datalist id="object-ids">{project?.objects.map(id => <option key={id} value={id} />)}</datalist>
    <datalist id="windows-object-ids">{project?.windowsObjects.map(id => <option key={id} value={id} />)}</datalist>
    <datalist id="android-object-ids">{project?.mobileObjects.map(id => <option key={id} value={id} />)}</datalist>
    <header className="top">
      <div className="brand"><span aria-hidden="true" className="mark">A</span><h1>Automation Studio</h1></div>
      <div className="actions">
        <button disabled={disabled || unsaved || recording} onClick={() => setNewProjectOpen(true)}>New project</button>
        <button className="secondary" disabled={disabled || recording} onClick={() => void openProject(false)}>Open project</button>
        <button className="secondary" disabled={disabled || recording} onClick={() => void openProject(true)}>Open sample</button>
        <button className="secondary" disabled={disabled || recording} onClick={() => void openProject("android")}>Android sample</button>
        <button className="secondary" disabled={disabled || recording} onClick={() => void openProject("windows")}>Windows sample</button>
        {project && <button className="secondary" disabled={disabled || recording} onClick={() => void operate(async () => setWindowsSpy(await api.inspectWindows(profile)))}>Windows Object Spy</button>}
        {project && <button className="secondary" disabled={disabled || recording} onClick={() => void operate(() => api.openHistory())}>Run history</button>}
      </div>
    </header>
    <div className="layout">
      <aside className="explorer" aria-label="Project explorer">
        <h2>{project?.name ?? "Project"}</h2>
        {project && <div className="actions">
          <button className="secondary" disabled={disabled || recording} onClick={() => void operate(async () => setGroups(await api.listGroups()))}>Test suites</button>
          <button className="secondary" disabled={disabled || recording} onClick={() => void operate(async () => setGitState(await api.gitStatus()))}>Version control</button>
        </div>}
        {project ? <><h3>Test cases</h3><ul>{project.cases.map(id => <li key={id}>
          <button className={id === draft?.id ? "selected" : ""} aria-current={id === draft?.id ? "page" : undefined}
            disabled={disabled} onClick={() => void openCase(id)} title={id}>{fileName(id)}</button>
        </li>)}</ul><form className="new-case" onSubmit={event => {
          event.preventDefault();
          void operate(async () => {
            const test = await api.newCase(testName);
            setProject(current => current && ({ ...current, cases: [...current.cases, test.id].sort() }));
            setTestName("");
            openBuffer(untouched(test));
          });
        }}>
          <label>Test name<input required maxLength={100} value={testName} disabled={disabled || changed || recording} onChange={e => setTestName(e.target.value)} /></label>
          <button disabled={disabled || changed || recording || !testName.trim()}>New test</button>
        </form>{(["profile", "object"] as const).map(kind => <details className="project-settings" key={kind}>
          <summary>{kind === "profile" ? "Profiles" : "Object repository"}</summary>
          <button disabled={disabled || recording} onClick={() => setSetting({ kind })}>{kind === "profile" ? "New profile" : "New object"}</button>
          <ul>{(kind === "profile" ? project.profiles : [...project.objects, ...project.mobileObjects, ...project.windowsObjects].sort()).map(id => <li key={id}>
            <button disabled={disabled || recording} title={id} onClick={() => void operate(async () => setSetting({ kind, file: await api.openSetting(kind, id) }))}>{id}</button>
          </li>)}</ul>
        </details>)}</> : <p>Open a project to browse its TypeScript tests.</p>}
      </aside>
      <main className="workspace">
        {!!tabs.size && <div className="case-tabs" role="tablist" aria-label="Open test cases">{[...tabs].map(([id, tab]) => <div key={id}>
          <button role="tab" aria-selected={id === draft?.id} title={id} disabled={disabled || recording} onClick={() => void openCase(id)}>
            {fileName(id)}{(id === draft?.id ? changed : tab.source !== tab.draft.source) && <span aria-label="Unsaved"> *</span>}</button>
          <button type="button" disabled={disabled || recording} aria-label={"Close " + id} onClick={() => void closeTab(id)}>×</button>
        </div>)}</div>}
        {draft ? <>
          <div className="workspace-heading">
            <div><p className="path">{draft.id}</p><h2>{fileName(draft.id)}{changed && <span className="unsaved">Unsaved</span>}</h2></div>
            <div className="actions">
              <button disabled={disabled || !changed} onClick={() => void operate(async () => load(await api.openCase(draft.id)))}>Discard edits</button>
              <button className="primary" disabled={disabled || !changed} onClick={() => void save()}>Save</button>
            </div>
          </div>
          <div className="modes" aria-label="Editor mode">
            <button disabled={disabled} aria-pressed={mode === "manual"} onClick={() => void changeMode("manual")}>Manual</button>
            <button disabled={disabled} aria-pressed={mode === "script"} onClick={() => void changeMode("script")}>Script</button>
            {mode === "manual" && <div className="actions history">
              <button disabled={disabled || history.past.length === 0} onClick={() => void restore("undo")}>Undo</button>
              <button disabled={disabled || history.future.length === 0} onClick={() => void restore("redo")}>Redo</button>
            </div>}
          </div>
          {notice && <p className="notice" role="status">{notice}</p>}
          {mode === "script"
            ? <ScriptEditor key={draft.id} id={draft.id} source={source} update={value => { setSource(value); setHistory({ past: [], future: [] }); }} busy={disabled} />
            : <>
              {view?.diagnostic && <p className="notice" role="status">{view.diagnostic}</p>}
              <ol className="steps" aria-label="Test steps">
                {view?.rows.map((item, index) => <li key={index}><button onFocus={() => setSelected(index)} onClick={() => setSelected(index)} aria-pressed={selected === index}>
                  <span className="step-number">{String(index + 1).padStart(2, "0")}</span>
                  <strong style={{ paddingInlineStart: Math.min(item.depth ?? 0, 8) * 12 }}>
                    {item.kind === "keyword" ? label(item.name) : item.kind === "variable" ? `Variable ${item.name}` :
                      item.kind === "block" ? (item.closes ? `End ${item.label.toLowerCase()}` : item.label) : "Custom code"}
                  </strong>
                  <code>{item.kind === "keyword" ? item.arguments.map(arg => arg.value && typeof arg.value === "object"
                    ? "Input · " + arg.value.input : JSON.stringify(arg.value)).join(", ") :
                    item.kind === "variable" ? JSON.stringify(item.initial.value) : item.text}</code>
                </button></li>)}
              </ol>
              {row?.kind === "keyword" && view && <StepDetails key={view.revision + "/" + selected} row={row} index={selected}
                canMoveUp={view.rows[selected - 1]?.kind === "keyword"} canMoveDown={view.rows[selected + 1]?.kind === "keyword"}
                busy={disabled} edit={edit} />}
              {row?.kind === "variable" && view && <VariableDetails key={view.revision + "/" + selected} row={row} index={selected} busy={disabled} edit={edit} />}
              {row?.kind === "code" && <div className="details"><pre>{row.text}</pre><button onClick={() => void changeMode("script")}>Open in Script</button></div>}
              {row?.kind === "block" && !row.closes && <div className="details">{row.text && <pre>{row.text}</pre>}
                <button onClick={() => void changeMode("script")}>Edit block in Script</button></div>}
              {view?.body && <AddStep total={view.rows.length} selected={selected} row={row}
                keywords={project?.keywords ?? []} busy={disabled} edit={edit} />}
              {view?.body && <AddVariable busy={disabled} edit={edit} />}
            </>}
        </> : <section className="welcome"><h2>{project ? project.cases.length ? "Choose a test case" : "Create your first test" : "Open your first test"}</h2>
          {project ? <p>{project.cases.length ? "Select a test from the project explorer." : "Enter a test name in the project explorer, then choose New test to add Manual steps."}</p> : <>
            <p>Open the sample to edit and run a test, or create a project for your application.</p>
            <button className="primary" disabled={disabled} onClick={() => void openProject(true)}>Open sample project</button></>}
          {notice && <p className="notice" role="status">{notice}</p>}
        </section>}
      </main>
      <aside className="inspector" aria-label="Run test">
        <h2>Run test</h2>
        <label><span>Profile</span><select disabled={disabled || recording || !project} value={profile} onChange={event => setProfile(event.currentTarget.value)}>
          {project?.profiles.map(item => <option key={item}>{item}</option>)}
        </select></label>
        <label><span>Browser</span><select disabled={disabled || recording} value={browser} onChange={event => setBrowser(event.currentTarget.value as BrowserName)}>
          {browserOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        {running
          ? <button className="danger" onClick={() => void api.cancel().catch(() => setNotice("Could not cancel the current run."))}>Stop test</button>
          : <button className="primary" disabled={!draft || changed || disabled || recording} onClick={() => void run()}>Run test</button>}
        {project && <button className="secondary" disabled={disabled || recording} onClick={() => setShowReadiness(true)}>Check readiness</button>}
        {changed && <p className="hint">Save your changes before running.</p>}
        {project && <section className="recorder" aria-label="Recorder">
          <h3>Recorder</h3>
          {!recording ? <>
            <button disabled={disabled || changed} onClick={() => void operate(async () => setAndroid(await api.startAndroid(profile)))}>Android Spy &amp; Recorder</button>
            <label><span>Start path</span><input value={recordPath} onChange={event => setRecordPath(event.currentTarget.value)} disabled={disabled} /></label>
            <button disabled={disabled || changed} onClick={() => void startRecording()}>Start recording</button>
          </> : <>
            <p className="hint">{paused ? "Capture paused" : "Recording session open"}</p>
            <div className="actions">
              <button disabled={disabled} onClick={() => void operate(async () => {
                await api.pauseRecording(!paused);
                setPaused(!paused);
              })}>{paused ? "Resume capture" : "Pause capture"}</button>
              <button disabled={disabled} onClick={() => void operate(async () => {
                await api.discardRecording();
                setRecording(false);
              })}>Discard</button>
            </div>
            <label><span>Expected value</span><input value={expected} disabled={disabled} onChange={event => setExpected(event.currentTarget.value)} /></label>
            <button disabled={disabled} onClick={() => void operate(async () => {
              setNotice("Click the field in the recording browser, or press Escape.");
              const picked = await api.addRecordingCheck(expected);
              setNotice(picked ? "Verification added." : "No object selected.");
            })}>Pick field and verify</button>
            <label><span>Recording name</span><input value={recordName} disabled={disabled} onChange={event => setRecordName(event.currentTarget.value)} /></label>
            <button disabled={disabled || !recordName.trim() || changed} onClick={() => void saveRecording()}>Save recording</button>
          </>}
        </section>}
        <RunReport key={result?.id ?? "pending"} result={result} running={running} progress={progress} />
      </aside>
    </div>
  </>;
}

const mount = document.getElementById("root");
if (!mount) throw new Error("Studio renderer mount is missing.");
createRoot(mount).render(<App />);
