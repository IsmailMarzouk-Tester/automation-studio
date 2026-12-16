import { useEffect, useRef, useState } from "react";
import type { StudioBridge } from "./contract.ts";
import type { CaptureAction } from "../android-recording.ts";

type SpyState = Awaited<ReturnType<StudioBridge["inspectAndroid"]>>;
type Saved = Awaited<ReturnType<StudioBridge["saveAndroid"]>>;
export function AndroidDialog({ initial, bridge, close, saved }: {
  initial: SpyState; bridge: StudioBridge; close: () => void; saved: (value: Saved) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState(initial);
  const [token, setToken] = useState(initial.elements[0]?.token ?? "");
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);
  function show(next: SpyState) { setView(next); setToken(next.elements[0]?.token ?? ""); }
  async function work(action: () => Promise<void>) {
    setBusy(true); setError("");
    try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  }
  const refresh = async () => show(await bridge.inspectAndroid());
  async function perform(action: CaptureAction) {
    const next = await bridge.androidAction(action);
    setView(next);
    if (!next.elements.length) { setToken(""); await refresh(); }
  }
  const discard = () => work(async () => { try { await bridge.discardAndroid(); } finally { close(); } });
  const selected = view.elements.find(row => row.token === token);
  return <dialog ref={dialog} className="settings" aria-labelledby="spy-title" onCancel={event => { event.preventDefault(); if (!busy) void discard(); }}>
    <h2 id="spy-title">Android Spy &amp; Recorder</h2>
    <p>{view.simulated ? "Simulated Android sample" : "Configured Appium device"} · {view.steps} recorded steps</p>
    <fieldset disabled={busy}>
      <label>Visible element<select value={token} onChange={e => setToken(e.target.value)}>
        {view.elements.map(row => <option key={row.token} value={row.token}>{row.locator.value} ({row.locator.kind})</option>)}
      </select></label>
      <div className="actions">
        <button onClick={() => void work(refresh)}>Refresh elements</button>
        <button disabled={!selected} onClick={() => void work(() => perform({ name: "tap", token }))}>Tap</button>
        <button onClick={() => void work(() => perform({ name: "back" }))}>Back</button>
        <button disabled={!selected} onClick={() => void work(() => perform({ name: "verifyVisible", token }))}>Verify visible</button>
      </div>
      <label>Test text<input value={text} disabled={!selected || selected.protected} onChange={e => setText(e.target.value)} /></label>
      <div className="actions">
        <button disabled={!selected || selected.protected} onClick={() => void work(() => perform({ name: "setText", token, text }))}>Enter text</button>
        <button disabled={!selected || selected.protected} onClick={() => void work(() => perform({ name: "verifyText", token, text }))}>Verify text</button>
      </div>
      <label>Test name<input value={name} maxLength={100} onChange={e => setName(e.target.value)} /></label>
      <div className="actions">
        <button className="primary" disabled={!view.steps || !name.trim()} onClick={() => void work(async () => { const result = await bridge.saveAndroid(name.trim()); await saved(result); })}>
          {view.verified ? "Save test" : "Save draft"}</button>
        <button onClick={() => void discard()}>Discard and close</button>
      </div>
    </fieldset>
    {error && <p role="alert" className="notice">{error}</p>}
  </dialog>;
}
