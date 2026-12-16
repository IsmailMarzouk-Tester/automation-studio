import { useEffect, useRef, useState } from "react";
import type { StudioBridge } from "./contract.ts";

type Inspection = Awaited<ReturnType<StudioBridge["inspectWindows"]>>;
export function WindowsDialog({ initial, bridge, close, saved }: {
  initial: Inspection; bridge: StudioBridge; close(): void; saved(id: string): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, update] = useState(initial);
  const [selected, select] = useState(-1);
  const [id, rename] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, report] = useState("");
  const row = view.rows[selected];
  useEffect(() => { dialog.current?.showModal(); }, []);
  async function work(action: () => Promise<void>) {
    setBusy(true); report("");
    try { await action(); } catch (e) { report(e instanceof Error ? e.message : "The operation failed."); }
    finally { setBusy(false); }
  }
  const finish = () => void work(async () => { try { await bridge.closeWindows(); } finally { close(); } });
  return <dialog ref={dialog} className="settings" aria-labelledby="win-spy" onCancel={e => { e.preventDefault(); if (!busy) finish(); }}>
    <h2 id="win-spy">Windows Object Spy</h2>
    <p>{view.simulated ? "Simulated Windows application" : "Configured Windows application"}</p>
    <form onSubmit={e => { e.preventDefault(); if (row?.locator) void work(async () => {
      const result = await bridge.saveWindowsObject(view.snapshot, selected, id);
      try { await bridge.closeWindows(); } finally { saved(result.id); }
    }); }}>
      <fieldset disabled={busy}>
        <label>UI Automation tree<select size={9} value={selected} onChange={e => {
          const n = Number(e.target.value); select(n); rename(view.rows[n]?.locator?.value ?? "");
        }}>
          <option value={-1} disabled>Select a control</option>
          {view.rows.map((node, n) => <option key={n} value={n} disabled={!node.locator}>
            {"\u00a0".repeat(Math.min(node.depth, 12) * 2)}{node.type} {node.locator?.value ?? "(no unique locator)"}
          </option>)}
        </select></label>
        {view.truncated && <p>Showing up to 250 visible controls.</p>}
        {row?.locator && <p>{row.locator.kind} · {row.locator.value}</p>}
        <label>Repository object ID<input value={id} required onChange={e => rename(e.target.value)} /></label>
        <button type="button" disabled={!row?.locator || row.protected} onClick={() => void work(async () => {
          const index = selected; select(-1); rename(""); update(await bridge.clickWindows(view.snapshot, index));
        })}>Click selected control</button>
        <button type="button" onClick={() => void work(async () => { select(-1); rename(""); update(await bridge.refreshWindows()); })}>Refresh</button>
        <button disabled={!row?.locator || !id.trim()}>Save object</button>
        <button type="button" onClick={finish}>Close</button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  </dialog>;
}

