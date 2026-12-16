import { useEffect, useRef, useState } from "react";
import type { GitAction, GitState } from "../git.ts";
import type { StudioBridge } from "./contract.ts";

const labels: Record<string, string> = { ".": "—", "?": "New", A: "Added", M: "Modified", D: "Deleted", T: "Type changed", U: "Conflict" };
export function GitDialog({ bridge, initial, unsaved, close, pulled }: {
  bridge: StudioBridge; initial: GitState; unsaved: boolean; close(): void; pulled(): Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState(initial);
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const repo = state.kind === "repository" ? state : undefined;
  const staged = repo?.changes.filter(c => c.staged !== ".") ?? [];
  const blocked = Boolean(repo?.operation || repo?.changes.some(c => c.conflict));
  const picked = repo?.changes.filter(c => selected.includes(c.path)) ?? [];
  const toStage = picked.filter(c => c.worktree !== ".").map(c => c.path);
  const toUnstage = picked.filter(c => c.staged !== ".").map(c => c.path);
  async function work(action?: GitAction) {
    setBusy(true); setError(""); setNotice("");
    try {
      const next = action ? await bridge.changeGit(action) : await bridge.gitStatus();
      setState(next); setSelected([]);
      if (action?.kind === "commit" && next.kind === "repository") {
        setMessage(""); setNotice("Created commit " + next.head.slice(0, 9) + ".");
      }
      if (action?.kind === "pull" && next.kind === "repository") {
        if (next.head === repo?.head) setNotice("Already up to date.");
        else { await pulled(); setNotice("Updated to " + next.head.slice(0, 9) + "."); }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Git operation failed.");
      try { setState(await bridge.gitStatus()); setSelected([]); } catch { /* The original failure stays visible. */ }
    } finally { setBusy(false); }
  }
  return <dialog className="git-dialog" ref={dialog} aria-labelledby="git-title" onCancel={e => {
    e.preventDefault(); if (!busy) close();
  }}>
    <h2 id="git-title">Version control</h2>
    {state.kind === "parent" && <p>This project is inside a larger repository. Open a project at its repository root to manage Git in Studio.</p>}
    {state.kind === "none" && <><p>This project has no Git repository.</p>
      <button disabled={busy} onClick={() => void work({ kind: "init" })}>Initialize repository</button></>}
    {repo && <>
      <p><strong>{repo.branch}</strong>{repo.head === "(initial)" ? " · First commit pending" : " · " + repo.head.slice(0, 9)}
        {repo.upstream && <> · {repo.upstream} · {repo.ahead} ahead · {repo.behind} behind</>}</p>
      {blocked && <p role="alert">Finish {repo.operation ?? "conflict resolution"} in Git before changing these files.</p>}
      {unsaved && <p>Save your editor changes to include them in Git or pull updates.</p>}
      {repo.changes.length ? <div className="git-files"><table><thead><tr><th>File</th><th>Staged</th><th>Working tree</th></tr></thead>
        <tbody>{repo.changes.map(c => <tr key={c.path}><td><label><input type="checkbox" disabled={busy || blocked || c.path.endsWith("/")}
          checked={selected.includes(c.path)} onChange={e => setSelected(e.currentTarget.checked ? [...selected, c.path] : selected.filter(p => p !== c.path))} />
          <span>{c.path}</span></label></td><td>{labels[c.staged] ?? c.staged}</td><td>{labels[c.worktree] ?? c.worktree}</td></tr>)}</tbody></table></div>
        : <p>Working tree clean.</p>}
      {repo.changes.length > 0 && <div className="actions">
        <button disabled={busy || blocked || !toStage.length} onClick={() => void work({ kind: "stage", paths: toStage, revision: repo.revision })}>Stage selected</button>
        <button disabled={busy || blocked || !toUnstage.length} onClick={() => void work({ kind: "unstage", paths: toUnstage, revision: repo.revision })}>Unstage selected</button>
      </div>}
      {staged.length > 0 && <form onSubmit={e => { e.preventDefault(); if (!busy && !blocked && message.trim()) void work({ kind: "commit", message, revision: repo.revision }); }}>
        <label>Commit message<input maxLength={4000} value={message} disabled={busy} onChange={e => setMessage(e.currentTarget.value)} /></label>
        <button className="primary" disabled={busy || blocked || !message.trim() || repo.branch === "(detached)"}>Commit staged files ({staged.length})</button></form>}
      {repo.upstream && <button disabled={busy || blocked || unsaved || repo.changes.length > 0} onClick={() => void work({ kind: "pull", revision: repo.revision })}>Pull updates</button>}
      {!repo.upstream && repo.head !== "(initial)" && <p>Set the branch upstream in Git to enable pulling updates.</p>}
    </>}
    <div className="actions"><button disabled={busy} onClick={() => void work()}>Refresh</button>
      <button disabled={busy} onClick={close}>Close</button></div>
    <div role="status">{busy ? "Working…" : notice}</div>{error && <p role="alert">{error}</p>}
  </dialog>;
}
