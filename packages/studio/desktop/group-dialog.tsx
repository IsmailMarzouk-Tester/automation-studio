import { useEffect, useRef, useState } from "react";
import type { BrowserName } from "../../engine-web/browser.ts";
import type { DataSource } from "../../runner/suite.ts";
import type { DataBinding, GroupResult, NewCollection, NewSuite } from "../run-group.ts";
import type { StudioBridge } from "./contract.ts";

type Choices = Awaited<ReturnType<StudioBridge["listGroups"]>>;

function CollectionForm({ suites, profiles, browsers, profile, browser, busy, save, cancel }: {
  suites: string[]; profiles: string[]; browsers: [BrowserName, string][]; profile: string; browser: BrowserName;
  busy: boolean; save(input: NewCollection): void; cancel(): void;
}) {
  const [name, setName] = useState("");
  const [parallel, setParallel] = useState(1);
  const [targets, setTargets] = useState<NewCollection["targets"]>([{ suite: suites[0], profile, browser }]);
  function change(index: number, fields: Partial<NewCollection["targets"][number]>) {
    setTargets(current => current.map((item, at) => at === index ? { ...item, ...fields } : item));
  }
  return <form aria-label="New collection" onSubmit={e => {
    e.preventDefault();
    if (!busy && name.trim()) save({ name: name.trim(), parallel, targets });
  }}>
    <div className="field-pair">
      <label>Collection name<input autoFocus required maxLength={100} disabled={busy} value={name} onChange={e => setName(e.currentTarget.value)} /></label>
      <label>Parallel targets<select disabled={busy} value={parallel} onChange={e => setParallel(Number(e.currentTarget.value))}>
        {[1,2,3,4,5,6,7,8].map(n => <option key={n}>{n}</option>)}
      </select></label>
    </div>
    <div className="collection-targets">
      {targets.map((target, i) => <fieldset key={i} disabled={busy}>
        <legend>Target {i + 1}</legend>
        <div className="field-pair">
          <label>Suite<select value={target.suite} onChange={e => change(i, { suite: e.currentTarget.value })}>
            {suites.map(file => <option key={file} value={file}>{file.slice(0, -5)}</option>)}
          </select></label>
          <label>Profile<select value={target.profile} onChange={e => change(i, { profile: e.currentTarget.value })}>
            {profiles.map(id => <option key={id}>{id}</option>)}
          </select></label>
          <label>Browser<select value={target.browser} onChange={e => change(i, { browser: e.currentTarget.value as BrowserName })}>
            {browsers.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
        </div>
        <div className="field-pair">
          <label>Tag (optional)<input placeholder="All tests" value={target.tags?.[0] ?? ""}
            onChange={e => change(i, { tags: e.currentTarget.value ? [e.currentTarget.value] : undefined })} /></label>
          <button type="button" aria-label={"Remove target " + (i + 1)} disabled={targets.length === 1}
            onClick={() => setTargets(targets.filter((_, at) => at !== i))}>Remove</button>
        </div>
      </fieldset>)}
    </div>
    <div className="actions">
      <button type="button" disabled={busy} onClick={() => setTargets([...targets, { ...targets[targets.length - 1] }])}>Add target</button>
      <button type="submit" className="primary" disabled={busy || !name.trim()}>Save collection</button>
      <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
    </div>
  </form>;
}

function CaseData({ id, files, bridge, busy, update }: {
  id: string; files: string[]; bridge: StudioBridge; busy: boolean; update(binding?: DataBinding): void;
}) {
  const [selection, setSelection] = useState<DataSource>();
  const jsonFiles = files.filter(name => /\.json$/i.test(name));
  const file = selection?.file ?? "";
  const excel = /\.xlsx$/i.test(file);
  const [preview, setPreview] = useState<Awaited<ReturnType<StudioBridge["dataColumns"]>>>();
  const [error, setError] = useState("");
  const [pairs, setPairs] = useState<{ input: string; column: string }[]>([]);
  useEffect(() => {
    if (!selection) return;
    let current = true;
    const timer = setTimeout(() => {
      bridge.dataColumns(selection).then(metadata => {
        if (!current) return;
        setPreview(metadata);
        setPairs([{ input: "", column: metadata.columns[0] }]);
      }).catch(cause => {
        if (current) setError(cause instanceof Error ? cause.message : "Could not read data columns.");
      });
    }, excel ? 400 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [bridge, selection, excel]);
  function choose(next?: DataSource) {
    setSelection(next); setPreview(undefined); setError(""); setPairs([]);
    update(next ? { ...next, bindings: {} } : undefined);
  }
  function change(next: typeof pairs) {
    if (!selection || !preview) return;
    setPairs(next);
    const bindings = Object.fromEntries(next.map(pair => [pair.input, pair.column]));
    update({ ...selection, ...(preview.sheet ? { sheet: preview.sheet } : {}),
      bindings: Object.keys(bindings).length === next.length ? bindings : {} });
  }
  const duplicate = new Set(pairs.map(p => p.input)).size !== pairs.length;
  return <div className="case-data">
    <label>Data file for {id}
      <select disabled={busy} value={selection?.source === "sqlite" ? "sqlite:" + file : file} onChange={e => {
        const selected = e.currentTarget.value;
        choose(!selected ? undefined : selected.startsWith("sqlite:") ? { file: selected.slice(7), source: "sqlite" } : { file: selected });
      }}>
        <option value="">Run once</option>
        <optgroup label="CSV, JSON or Excel">
          {files.map(item => <option key={item}>{item}</option>)}
        </optgroup>
        {jsonFiles.length > 0 && <optgroup label="SQLite query (read-only)">
          {jsonFiles.map(item => <option key={item} value={"sqlite:" + item}>SQLite · {item}</option>)}
        </optgroup>}
      </select>
    </label>
    {excel && <label>Worksheet name (optional)
      <input disabled={busy} placeholder="First visible worksheet" value={selection?.sheet ?? ""}
        onChange={e => choose({ file, sheet: e.currentTarget.value || undefined })} />
    </label>}
    {file && !preview && !error && <p role="status">Loading columns…</p>}
    {error && <p role="alert">{error}</p>}
    {preview && <>
      <p>{preview.sheet && "Worksheet " + preview.sheet + " · "}{preview.count} data rows</p>
      {pairs.map((pair, i) => <div key={i} className="field-pair">
        <label>Input name<input disabled={busy} required pattern="[A-Za-z_][A-Za-z0-9_]*" placeholder="displayName" value={pair.input}
          onChange={e => change(pairs.map((p, at) => at === i ? { ...p, input: e.currentTarget.value } : p))} /></label>
        <label>Column<select disabled={busy} value={pair.column}
          onChange={e => change(pairs.map((p, at) => at === i ? { ...p, column: e.currentTarget.value } : p))}>
          {preview.columns.map(column => <option key={column} value={column}>{column}</option>)}
        </select></label>
        {pairs.length > 1 && <button type="button" disabled={busy} onClick={() => change(pairs.filter((_, at) => i !== at))}>Remove mapping</button>}
      </div>)}
      {duplicate && <p role="alert">Give each input a different name.</p>}
      <button type="button" disabled={busy} onClick={() => change([...pairs, { input: "", column: preview.columns[0] }])}>Add mapping</button>
    </>}
  </div>;
}

function SuiteForm({ cases, busy, bridge, save, cancel }: {
  cases: string[]; busy: boolean; bridge: StudioBridge; save(input: NewSuite): void;
  cancel(): void;
}) {
  const [name, setName] = useState("");
  const [tags, setTags] = useState("");
  const [retries, setRetries] = useState(0);
  const [tests, setTests] = useState<string[]>([]);
  const [files, setFiles] = useState<string[]>([]);
  const [data, setData] = useState<Record<string, DataBinding>>({});
  const [fileError, setFileError] = useState(false);
  useEffect(() => {
    bridge.listDataFiles().then(setFiles).catch(() => setFileError(true));
  }, [bridge]);
  function bind(id: string, binding?: DataBinding) {
    setData(previous => {
      const next = { ...previous };
      if (binding) next[id] = binding;
      else delete next[id];
      return next;
    });
  }
  const incomplete = Object.values<DataBinding>(data).some(binding => !Object.keys(binding.bindings).length);
  function move(from: number, to: number) {
    const next = [...tests];
    next.splice(to, 0, ...next.splice(from, 1));
    setTests(next);
  }
  return <form aria-label="New suite" onSubmit={event => {
    event.preventDefault();
    if (!busy && !incomplete && name.trim() && tests.length) save({ name: name.trim(), retries, tests, data, tags: tags.split(",").map(s => s.trim()).filter(Boolean) });
  }}>
    <label>Suite name<input autoFocus required maxLength={100} disabled={busy} value={name} onChange={e => setName(e.currentTarget.value)} /></label>
    <div className="field-pair">
      <label>Tags for all tests<input disabled={busy} placeholder="smoke, regression" value={tags} onChange={e => setTags(e.currentTarget.value)} /></label>
      <label>Retries on failure<select disabled={busy} value={retries} onChange={e => setRetries(Number(e.currentTarget.value))}>
        {[0,1,2,3,4,5].map(n => <option key={n}>{n}</option>)}
      </select></label>
    </div>
    <label>Add test case<select disabled={busy || tests.length === cases.length} value="" onChange={e => setTests([...tests, e.currentTarget.value])}>
      <option value="" disabled>{tests.length === cases.length ? "All cases added" : "Choose a saved test"}</option>
      {cases.filter(id => !tests.includes(id)).map(id => <option key={id}>{id}</option>)}
    </select></label>
    {fileError && <p role="alert">Could not list the project's Data Files folder.</p>}
    {!fileError && !files.length && <p>For data-driven tests, add a CSV, JSON, Excel workbook or SQLite query file to Data Files and reopen this form.</p>}
    {tests.length > 0 && <ol className="suite-order" aria-label="Test order">{tests.map((id, i) => <li key={id}>
      <div className="actions"><span>{id}</span>
        <button type="button" disabled={busy || !i} aria-label={"Move up " + id} onClick={() => move(i, i - 1)}>↑</button>
        <button type="button" disabled={busy || i === tests.length - 1} aria-label={"Move down " + id} onClick={() => move(i, i + 1)}>↓</button>
        <button type="button" disabled={busy} aria-label={"Remove " + id} onClick={() => {
          bind(id); setTests(tests.filter(t => t !== id));
        }}>Remove</button>
      </div>
      {files.length > 0 && <CaseData id={id} files={files} bridge={bridge} busy={busy} update={binding => bind(id, binding)} />}
    </li>)}</ol>}
    <div className="actions">
      <button type="submit" className="primary" disabled={busy || !name.trim() || !tests.length || incomplete}>Save suite</button>
      <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
    </div>
  </form>;
}

export function GroupDialog({ bridge, choices: initial, cases, profiles, initialProfile, initialBrowser, browsers, unsaved, close }: {
  bridge: StudioBridge; choices: Choices; cases: string[]; profiles: string[];
  initialProfile: string; initialBrowser: BrowserName; browsers: [BrowserName, string][]; unsaved: boolean; close(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [choices, setChoices] = useState(initial);
  const [creating, setCreating] = useState<"suite" | "collection">();
  const suites = choices.filter(item => item.kind === "suite").map(item => item.filename);
  const [saving, setSaving] = useState(false);
  const [index, setIndex] = useState(0);
  const [profile, setProfile] = useState(initialProfile);
  const [browser, setBrowser] = useState(initialBrowser);
  const [parallel, setParallel] = useState(1);
  const [tag, setTag] = useState("");
  const [evidence, setEvidence] = useState(false);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [result, setResult] = useState<GroupResult>();
  const [error, setError] = useState("");
  const choice = choices[index];
  useEffect(() => { dialog.current?.showModal(); }, []);

  function showForm(kind?: "suite" | "collection") {
    setResult(undefined);
    setError("");
    setCreating(kind);
  }

  async function save(input: NewSuite | NewCollection) {
    setSaving(true);
    setError("");
    try {
      const saved = "targets" in input ? await bridge.createCollection(input) : await bridge.createSuite(input);
      setChoices([...choices, saved]);
      setIndex(choices.length);
      setTag("");
      setParallel(1);
      setCreating(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this selection.");
    } finally { setSaving(false); }
  }

  async function start() {
    if (!choice || running || unsaved) return;
    setRunning(true);
    setError("");
    setResult(undefined);
    try {
      const filename = choice.filename;
      const next = await bridge.runGroup(choice.kind === "suite" ? { kind: "suite", filename, profile, browser, parallel, tag, evidence }
        : { kind: "collection", filename, evidence });
      if (next) setResult(next);
      else setError("The run stopped before a report was available.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The run could not start.");
    } finally { setRunning(false); setStopping(false); }
  }

  async function stop() {
    setStopping(true);
    try { await bridge.cancel(); }
    catch { setError("Could not stop the current run."); setStopping(false); }
  }

  return <dialog ref={dialog} className="group-dialog" aria-labelledby="groups-title" onCancel={e => {
    e.preventDefault();
    if (!running && !saving) close();
  }}>
    <div className="result-header"><h2 id="groups-title">Test suites</h2>
      <div className="actions">
        {!creating && <button type="button" disabled={running || unsaved || !cases.length} onClick={() => showForm("suite")}>New suite</button>}
        {!creating && <button type="button" disabled={running || unsaved || !suites.length} onClick={() => showForm("collection")}>New collection</button>}
        <button type="button" disabled={running || saving} onClick={close}>Close</button>
      </div>
    </div>
    {creating === "suite" && <SuiteForm bridge={bridge} cases={cases} busy={saving} save={save} cancel={() => showForm()} />}
    {creating === "collection" && <CollectionForm suites={suites} profiles={profiles} browsers={browsers} profile={profile}
      browser={browser} busy={saving} save={save} cancel={() => showForm()} />}
    {!creating && (!choice ? <p>{!cases.length ? "Save a test case before creating a suite." : unsaved ? "Save your open edits before creating a suite." :
        "Choose New suite to run saved cases together."}</p> :
      <form onSubmit={e => { e.preventDefault(); void start(); }} onChange={() => { setResult(undefined); setError(""); }}>
        <label>Suite or collection
          <select disabled={running} value={index} onChange={e => setIndex(Number(e.currentTarget.value))}>
            {choices.map((item, at) => <option value={at} key={item.kind + item.filename}>
              {item.kind === "suite" ? "Suite" : "Collection"} · {item.filename.slice(0, -5)}
            </option>)}
          </select>
        </label>
        {choice.kind === "suite" ? <>
          <div className="field-pair">
            <label>Profile<select disabled={running} value={profile} onChange={e => setProfile(e.currentTarget.value)}>
              {profiles.map(name => <option key={name}>{name}</option>)}
            </select></label>
            <label>Browser<select disabled={running} value={browser} onChange={e => setBrowser(e.currentTarget.value as BrowserName)}>
              {browsers.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
          </div>
          <div className="field-pair">
            <label>Tag (optional)<input disabled={running} placeholder="All tests" value={tag} onChange={e => setTag(e.currentTarget.value)} /></label>
            <label>Parallel tests<select disabled={running} value={parallel} onChange={e => setParallel(Number(e.currentTarget.value))}>
              {[1,2,3,4,5,6,7,8].map(n => <option key={n}>{n}</option>)}
            </select></label>
          </div>
        </> : <p>Each target uses the profile, browser and tags saved in the collection.</p>}
        <label className="record-evidence"><input type="checkbox" disabled={running} checked={evidence}
          onChange={e => setEvidence(e.currentTarget.checked)} />Save browser screenshots and traces on failure</label>
        {unsaved && <p>Save or discard edits in all open tabs before running the saved tests.</p>}
        <div className="actions">
          {running ? <><button className="danger" type="button" disabled={stopping} onClick={() => void stop()}>Stop run</button>
            <span role="status">{stopping ? "Stopping…" : "Running " + choice.filename + "…"}</span></>
            : <button type="submit" className="primary" disabled={unsaved}>Run {choice.kind}</button>}
        </div>
      </form>)}
    {error && <p role="alert">{error}</p>}
    {result && <section aria-label="Run results">
      <h3 role="status"><span className={"result-" + result.outcome}>{result.outcome}</span> · {result.name}</h3>
      <p>{result.total} cases · {result.attempts} attempts</p>
      {result.issues.map((issue, i) => <p key={i}>{issue}</p>)}
      {result.rows.length > 0 && <div className="group-rows"><table>
        <thead><tr><th>Test case</th><th>Target</th><th>Attempts</th><th>Result</th></tr></thead>
        <tbody>{result.rows.map((row, i) => <tr key={i}>
          <td>{row.test}{row.row !== null && " · row " + row.row}
            {row.reason && <p>{row.reason}</p>}
            {row.expected !== undefined && <p>Expected {JSON.stringify(row.expected)} · Actual {JSON.stringify(row.actual)}</p>}
          </td>
          <td>{row.target}</td><td>{row.attempts}</td><td className={"result-" + row.outcome}>{row.outcome}</td>
        </tr>)}</tbody>
      </table></div>}
      {result.total > result.rows.length && <p>Showing {result.rows.length} of {result.total} cases, prioritizing issues.</p>}
      {result.reportSaved ? <button onClick={() => void bridge.showReport(result.id).catch(() => setError("The report is unavailable."))}>
        Show report in folder</button> : <p role="alert">Could not save this report. Check the project's Reports folder.</p>}
    </section>}
  </dialog>;
}
