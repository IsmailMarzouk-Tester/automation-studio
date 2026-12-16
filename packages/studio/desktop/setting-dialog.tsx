import { useEffect, useRef, useState } from "react";
import type { LocatorSpec, Scalar } from "../../core/model.ts";
import type { AndroidTarget } from "../../core/android.ts";
import type { BrowserName } from "../../engine-web/browser.ts";
import type { SettingFile, SettingKind } from "../project-settings.ts";
import type { StudioBridge } from "./contract.ts";

type Props = {
  kind: SettingKind; file?: SettingFile; profile: string; browser: BrowserName; bridge: StudioBridge;
  close: () => void; saved: (kind: SettingKind, id: string, platform: string) => void;
};
type LocatorRow = { key: number; kind: LocatorSpec["kind"]; value: string; role: string };
type VariableRow = { key: number; name: string; type: "string" | "number" | "boolean"; text: string };
const roles = ["button", "link", "heading", "textbox", "checkbox", "combobox"];

export function SettingDialog({ kind, file, profile, browser, bridge, close, saved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const original = file?.value ?? {};
  const [id, setId] = useState(file?.id ?? "");
  const [url, setUrl] = useState(String(original.baseUrl ?? ""));
  const [platform, setPlatform] = useState(String(original.platform ?? "web"));
  const nativeObject = platform !== "web";
  const [nativeKind, setNativeKind] = useState(String(original.kind ?? "accessibilityId"));
  const [nativeValue, setNativeValue] = useState(String(original.value ?? ""));
  const [withWindows, setWithWindows] = useState(!!original.windows);
  const [windows, setWindows] = useState((original.windows as { serverUrl: string; app: string }) ?? { serverUrl: "http://127.0.0.1:4723", app: "" });
  const [withDevice, setWithDevice] = useState(!!original.android);
  const [device, setDevice] = useState<AndroidTarget>((original.android as AndroidTarget) ??
    { serverUrl: "http://127.0.0.1:4723", udid: "", appPackage: "", appActivity: "" });
  const [stepTimeout, setStepTimeout] = useState(String(original.timeoutMs ?? 2500));
  const [navigationTimeout, setNavigationTimeout] = useState(String(original.navigationTimeoutMs ?? ""));
  const [runTimeout, setRunTimeout] = useState(String(original.runTimeoutMs ?? 120000));
  const [variables, setVariables] = useState<VariableRow[]>(() => Object.entries(original.variables ?? {}).map(([name, value], key) => ({
    key, name, type: typeof value as VariableRow["type"], text: String(value)
  })));
  const [locators, setLocators] = useState<LocatorRow[]>(() => [original, ...(original.alternatives as Record<string, unknown>[] ?? [])]
    .map((spec, key) => ({ key, kind: (spec.kind ?? "testId") as LocatorRow["kind"], value: String(spec.value ?? ""), role: String(spec.role ?? "button") })));
  const nextKey = useRef(Math.max(variables.length, locators.length));
  const [path, setPath] = useState("/");
  const [matches, setMatches] = useState<number[]>();
  const [uses, setUses] = useState<{ file: string; line: number }[]>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);
  async function work(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try { await action(); }
    catch (error) { setMessage(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  }
  function value(): Record<string, unknown> {
    if (kind === "object") {
      if (nativeObject) return { ...original, platform, kind: nativeKind, value: nativeValue };
      const specs = locators.map(row => ({ kind: row.kind, value: row.value, ...(row.kind === "role" ? { role: row.role } : {}) }));
      const { role, alternatives, ...properties } = original;
      return { ...properties, ...specs[0], ...(specs.length > 1 ? { alternatives: specs.slice(1) } : {}) };
    }
    const values: Record<string, Scalar> = Object.create(null);
    for (const row of variables) {
      if (Object.hasOwn(values, row.name)) throw new Error("Each variable needs a unique name.");
      if (row.type === "number" && !row.text.trim()) throw new Error("Enter a number for " + row.name + ".");
      values[row.name] = row.type === "number" ? Number(row.text) : row.type === "boolean" ? row.text === "true" : row.text;
    }
    const { android, windows: oldWindows, navigationTimeoutMs, ...properties } = original;
    return { ...properties, baseUrl: url, timeoutMs: Number(stepTimeout), runTimeoutMs: Number(runTimeout), variables: values,
      ...(navigationTimeout ? { navigationTimeoutMs: Number(navigationTimeout) } : {}), ...(withDevice ? { android: device } : {}), ...(withWindows ? { windows } : {}) };
  }
  function updateVariable(key: number, edit: Partial<VariableRow>) {
    setVariables(rows => rows.map(row => row.key === key ? { ...row, ...edit } : row));
  }
  function updateLocator(key: number, edit: Partial<LocatorRow>) {
    setMatches(undefined);
    setLocators(rows => rows.map(row => row.key === key ? { ...row, ...edit } : row));
  }
  return <dialog ref={dialog} className="settings" aria-labelledby="setting-title" onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <form onSubmit={event => {
      event.preventDefault();
      void work(async () => { const result = await bridge.saveSetting(kind, id, value(), file?.revision ?? null); saved(kind, result.id, platform); });
    }}>
      <h2 id="setting-title">{file ? "Edit" : "New"} {kind === "profile" ? "profile" : "test object"}</h2>
      <fieldset disabled={busy}>
        <label>{kind === "profile" ? "Profile name" : "Object ID"}<input required readOnly={!!file} autoFocus={!file} value={id} onChange={e => setId(e.target.value)} /></label>
        {kind === "profile" ? <>
          <label>Application base URL<input type="url" required value={url} onChange={e => setUrl(e.target.value)} /></label>
          <div className="field-pair">
            <label>Step timeout (ms)<input type="number" required min={100} max={60000} value={stepTimeout} onChange={e => setStepTimeout(e.target.value)} /></label>
            <label>Page load timeout (ms)<input type="number" min={100} max={Number(runTimeout)} placeholder={stepTimeout}
              value={navigationTimeout} onChange={e => setNavigationTimeout(e.target.value)} /></label>
            <label>Run timeout (ms)<input type="number" required min={Number(stepTimeout)} max={3600000} value={runTimeout} onChange={e => setRunTimeout(e.target.value)} /></label>
          </div>
          <h3>Profile variables</h3>
          {variables.map(row => <div className="setting-row" key={row.key}>
            <label>Name<input required value={row.name} onChange={e => updateVariable(row.key, { name: e.target.value })} /></label>
            <label>Type<select value={row.type} onChange={e => {
              const type = e.target.value as VariableRow["type"];
              updateVariable(row.key, { type, text: type === "boolean" ? "true" : type === "number" ? "0" : row.text });
            }}>{["string", "number", "boolean"].map(type => <option key={type}>{type}</option>)}</select></label>
            <label>Value{row.type === "boolean"
              ? <select value={row.text} onChange={e => updateVariable(row.key, { text: e.target.value })}><option>true</option><option>false</option></select>
              : <input type={row.type === "number" ? "number" : "text"} step="any" value={row.text} onChange={e => updateVariable(row.key, { text: e.target.value })} />}</label>
            <button type="button" onClick={() => setVariables(rows => rows.filter(r => r.key !== row.key))}>Remove</button>
          </div>)}
          <button type="button" onClick={() => setVariables([...variables, { key: nextKey.current++, name: "", type: "string", text: "" }])}>Add variable</button>
          <label><input type="checkbox" checked={withWindows} onChange={e => setWithWindows(e.target.checked)} />Use Windows application</label>
          {withWindows && <div className="field-pair">
            <label>Windows Appium URL<input required type="url" value={windows.serverUrl} onChange={e => setWindows({ ...windows, serverUrl: e.target.value })} /></label>
            <label>Application path or ID<input required value={windows.app} onChange={e => setWindows({ ...windows, app: e.target.value })} /></label>
          </div>}
          <label><input type="checkbox" checked={withDevice} onChange={e => setWithDevice(e.target.checked)} />Use Android device</label>
          {withDevice && <div className="field-pair">{([["serverUrl", "Appium server URL"], ["udid", "Device UDID"],
            ["appPackage", "App package"], ["appActivity", "Start activity"]] as const).map(([key, title]) =>
            <label key={key}>{title}<input required value={device[key]} onChange={e => setDevice({ ...device, [key]: e.target.value })} /></label>)}</div>}
        </> : <>
          <label>Platform<select disabled={!!file} value={platform} onChange={e => { setPlatform(e.target.value); setNativeKind(e.target.value === "windows" ? "automationId" : "accessibilityId"); }}>
            <option value="web">Web</option><option value="android">Android</option><option value="windows">Windows desktop</option></select></label>
          {nativeObject ? <>
            <label>Strategy<select value={nativeKind} onChange={e => setNativeKind(e.target.value)}>{(platform === "windows" ? ["automationId", "name"] : ["accessibilityId", "resourceId"]).map(k => <option key={k}>{k}</option>)}</select></label>
            <label>Locator value<input required value={nativeValue} onChange={e => setNativeValue(e.target.value)} /></label>
          </> : <>
          {locators.map((row, index) => <div className="locator-row" key={row.key}>
            <h3>{index === 0 ? "Primary locator" : "Alternative " + index}</h3>
            <div className="field-pair"><label>Strategy<select value={row.kind} onChange={e => updateLocator(row.key, { kind: e.target.value as LocatorRow["kind"] })}>
              {["testId", "label", "role", "css", "xpath"].map(item => <option key={item}>{item}</option>)}</select></label>
              {row.kind === "role" && <label>Role<select value={row.role} onChange={e => updateLocator(row.key, { role: e.target.value })}>
                {roles.map(item => <option key={item}>{item}</option>)}</select></label>}
              <label>{row.kind === "role" ? "Accessible name" : "Locator value"}<input required value={row.value} onChange={e => updateLocator(row.key, { value: e.target.value })} /></label></div>
            {index > 0 && <button type="button" onClick={() => { setMatches(undefined); setLocators(rows => rows.filter(r => r.key !== row.key)); }}>Remove alternative</button>}
            {matches && <span role="status">{matches[index]} matches</span>}
          </div>)}
          <button type="button" onClick={() => { setMatches(undefined); setLocators([...locators, { key: nextKey.current++, kind: "label", value: "", role: "button" }]); }}>Add alternative</button>
          <label>Preview page path<input value={path} onChange={e => { setMatches(undefined); setPath(e.target.value); }} /></label>
          <button type="button" onClick={() => void work(async () => { setMatches(undefined); setMatches(await bridge.previewObject(profile, browser, path, value())); })}>Count matches</button>
          </>}
          {file && <button type="button" onClick={() => void work(async () => { setUses(await bridge.objectUses(file.id)); })}>Where used</button>}
          {uses && (uses.length ? <ul>{uses.map(use => <li key={use.file + ":" + use.line}>{use.file}, line {use.line}</li>)}</ul> : <p>No direct references in test cases or project keywords.</p>)}
        </>}
      </fieldset>
      {message && <p className="notice" role="alert">{message}</p>}
      <div className="actions"><button className="primary" disabled={busy}>Save {kind === "profile" ? "profile" : "object"}</button>
        <button type="button" disabled={busy} onClick={close}>Cancel</button></div>
    </form>
  </dialog>;
}
