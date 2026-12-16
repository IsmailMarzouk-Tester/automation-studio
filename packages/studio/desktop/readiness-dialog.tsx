import { useEffect, useRef, useState } from "react";
import type { StudioBridge } from "./contract.ts";
import type { ReadinessTarget } from "../../runner/readiness.ts";

const labels = { web: "Web browser", api: "API", android: "Android", windows: "Windows desktop" } satisfies Record<ReadinessTarget, string>;
type Report = Awaited<ReturnType<StudioBridge["readiness"]>>;

export function ReadinessDialog({ bridge, profile, browser, demo, initialTarget, close }: {
  bridge: StudioBridge; profile: string; browser: string; demo: boolean; initialTarget: ReadinessTarget; close(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState(initialTarget);
  const [checkUrl, setCheckUrl] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Report | undefined>();
  const [error, setError] = useState("");
  const webOrApi = target === "web" || target === "api";
  useEffect(() => { dialog.current?.showModal(); }, []);
  async function run() {
    setBusy(true); setResult(undefined); setError("");
    try { setResult(await bridge.readiness({ profile, target, browser, checkUrl: webOrApi && checkUrl })); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not check this project."); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="readiness" aria-labelledby="readiness-title" onCancel={event => {
    event.preventDefault(); if (!busy) close();
  }}>
    <h2 id="readiness-title">Project readiness</h2>
    <p>Profile <strong>{profile}</strong>{target === "web" && <> · Browser <strong>{browser}</strong></>}
      {demo && <> · Sample project</>}</p>
    <form onSubmit={event => { event.preventDefault(); if (!busy) void run(); }}>
      <label>Target<select value={target} disabled={busy} onChange={event => {
        setTarget(event.currentTarget.value as ReadinessTarget); setResult(undefined); setError("");
      }}>{Object.entries(labels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      {webOrApi && <label className="probe-option"><input type="checkbox" disabled={busy} checked={checkUrl} onChange={event => {
        setCheckUrl(event.currentTarget.checked); setResult(undefined); setError("");
      }} />{demo ? "Check the in-process sample URL" : "Check the profile URL with an unauthenticated HEAD request"}</label>}
      {!webOrApi && <p>{demo ? "The sample runs in the built-in simulator." : "Checks the Appium server. Run a test to verify the device and application."}</p>}
      <div className="actions"><button className="primary" disabled={busy}>{busy ? "Checking…" : "Run checks"}</button>
        <button type="button" disabled={busy} onClick={close}>Close</button></div>
    </form>
    <div aria-live="polite" aria-busy={busy}>
      {error && <p role="alert">{error}</p>}
      {result && <><h3>{result.outcome === "passed" ? "Selected checks passed" : result.outcome === "blocked" ? "Environment blocked" : "Check project settings"}</h3>
        <ul>{result.checks.map(item => <li key={item.name}><strong>{item.name}</strong>
          <span className={"result-" + item.status}> · {item.status}</span><div>{item.detail}</div></li>)}</ul></>}
    </div>
  </dialog>;
}

