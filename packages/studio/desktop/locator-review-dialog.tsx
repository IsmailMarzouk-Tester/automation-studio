import { useEffect, useRef, useState } from "react";
import type { Step } from "../../core/model.ts";
import { prepareLocatorReview } from "../locator-review.ts";
import type { StudioBridge } from "./contract.ts";

export function LocatorReviewDialog({ step, bridge, close, saved }: {
  step: Step; bridge: StudioBridge; close: () => void; saved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<{ revision: string; value: Record<string, unknown> }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
    let active = true;
    bridge.openSetting("object", step.target!).then(file => {
      const value = prepareLocatorReview(step, file);
      if (active) setPreview({ revision: file.revision, value });
    }).catch(error => { if (active) setMessage(error instanceof Error ? error.message : String(error)); });
    return () => { active = false; };
  }, [bridge, step]);
  async function apply() {
    if (!preview || busy) return;
    setBusy(true);
    try {
      await bridge.saveSetting("object", step.target!, preview.value, preview.revision);
      saved();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally { setBusy(false); }
  }
  return <dialog ref={dialog} aria-labelledby="locator-review-title" onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <h2 id="locator-review-title">Review locator change</h2>
    <p>Update <code>{step.target}</code> for future runs. The current primary will become the first alternative.</p>
    <dl><dt>Current primary</dt><dd><code>{JSON.stringify(step.locatorFallback!.primary)}</code></dd>
      <dt>Proposed primary</dt><dd><code>{JSON.stringify(step.locatorFallback!.used)}</code></dd></dl>
    {message && <p role="alert">{message}</p>}
    <div className="actions"><button disabled={busy} onClick={close}>Cancel</button>
      <button className="primary" disabled={busy || !preview} onClick={() => void apply()}>Apply to repository</button></div>
  </dialog>;
}
