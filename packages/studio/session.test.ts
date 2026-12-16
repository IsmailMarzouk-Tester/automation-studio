import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { StudioSession } from "./session.ts";
import { runStudioGroup } from "./run-group.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const fixture = fileURLToPath(new URL("../../fixtures/profile/", import.meta.url));

test("a Manual test saved with a named input runs ten isolated CSV rows and preserves a failed comparison", async () => {
  const runs = fileURLToPath(new URL("../../runs/", import.meta.url));
  const sample = fileURLToPath(new URL("../../fixtures/android/", import.meta.url));
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "manual-data-"));
  try {
    for (const file of ["project.studio.json", "Profiles", "Object Repository"])
      await cp(join(sample, file), join(root, file), { recursive: true });
    await mkdir(join(root, "Test Cases"));
    await mkdir(join(root, "Data Files"));
    const file = "browser-acceptance.csv";
    await cp(join(fixture, "Data Files", file), join(root, "Data Files", file));
    const studio = new StudioSession();
    await studio.openProject(root, true);
    const draft = await studio.newCase("Save from table");
    let source = draft.source, view = draft.view;
    const input = { input: "displayName" };
    const steps = [
      ["mobile.tap", ["profile"]], ["mobile.setText", ["name", input]], ["mobile.tap", ["save"]],
      ["mobile.tap", ["profile"]], ["mobile.verifyText", ["name", input]]
    ] as const;
    for (const [name, args] of steps) {
      ({ source, view } = await studio.edit(source, view.revision, { kind: "insert", before: view.rows.length, name, args: [...args] }));
    }
    await studio.saveCase(draft.id, source, draft.revision);
    const reopened = await studio.openCase(draft.id);
    assert.equal(reopened.view.rows.filter(row => row.kind === "keyword").length, 5);
    assert.deepEqual(await studio.dataColumns(file), { columns: ["name"], count: 10 });
    const base = { name: "Ten profiles", tests: [draft.id], retries: 0, tags: [] };
    const saved = await studio.createSuite({ ...base, data: { [draft.id]: { file, bindings: { displayName: "name" } } } });
    const run = { kind: "suite", profile: "healthy", browser: "chromium", filename: saved.filename, parallel: 3 } as const;
    const healthy = await runStudioGroup(await studio.groupTarget(run));
    assert.deepEqual([healthy.outcome, healthy.total, healthy.attempts], ["passed", 10, 10]);
    const report = JSON.parse(await readFile(join(root, "Reports", healthy.id, "suite.json"), "utf8"));
    const values = report.cases.map((entry: { attempts: { steps: { actual: string }[] }[] }) => entry.attempts[0].steps.at(-1)?.actual);
    assert.equal(new Set(values).size, 10);
    assert.equal(values[1], "QA row 02, comma");
    assert.equal(values[3], 'QA row 04 "quoted"');
    const broken = await runStudioGroup(await studio.groupTarget({ ...run, profile: "broken" }));
    assert.equal(broken.rows.length, 10);
    assert.ok(broken.rows.every((row, index) => row.outcome === "failed" && row.actual === "Original" && row.expected === values[index]));
    const unbound = await studio.createSuite({ ...base, name: "Unbound" });
    const missing = await runStudioGroup(await studio.groupTarget({ ...run, filename: unbound.filename }));
    assert.equal(missing.outcome, "invalid");
    assert.match(missing.rows[0].reason ?? "", /displayName/);
    await writeFile(join(root, "Data Files", "typed.json"), JSON.stringify([{ value: 0 }, { value: false }]));
    const typed = await studio.createSuite({ ...base, name: "Typed", data: {
      [draft.id]: { file: "typed.json", bindings: { displayName: "value" } }
    } });
    const result = await runStudioGroup(await studio.groupTarget({ ...run, filename: typed.filename, profile: "broken" }));
    assert.deepEqual(result.rows.map(row => row.expected), ["0", "false"]);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 3 }); }
});

test("opens fixture and validates the exact on-disk test revision sent to the runner", async () => {
  const session = new StudioSession();
  await assert.rejects(session.openCase("Save Profile.ts"), /Open a project first/);
  const project = await session.openProject(fixture, true);
  assert.equal(project.firstProfile, "healthy");
  assert.deepEqual(project.profiles, ["broken", "healthy", "restyled", "save-disabled", "wrong-status"]);
  assert.ok(project.cases.includes("Save Profile.ts"));
  assert.deepEqual(project.requests, ["records/create", "records/delete", "records/query", "records/read"]);
  assert.deepEqual(project.schemas, ["record"]);
  const test = await session.openCase("Save Profile.ts");
  const request = { id: test.id, revision: test.revision, profile: "broken", browser: "chrome" } as const;
  const target = await session.runTarget(request);
  assert.equal(target.demo, true);
  assert.equal(target.revision, test.revision);
  await assert.rejects(session.runTarget({ ...request, revision: "stale" }), /changed on disk/);
  await assert.rejects(session.runTarget({ ...request, id: "../other.ts" }), /Test Cases folder/);
});

test("applying multiple edits from the inspector changes only the selected arguments", async () => {
  const session = new StudioSession();
  await session.openProject(fixture);
  const test = await session.openCase("Save Profile.ts");
  const edited = await session.edit(test.source, test.revision, {
    kind: "update", row: 1, values: ["profile/other", "New display"]
  });
  assert.equal(edited.source, test.source.replace('setText("profile/name", "Studio QA")', 'setText("profile/other", "New display")'));
  assert.equal((await session.openCase(test.id)).source, test.source);
  await assert.rejects(session.edit(edited.source, test.revision, { kind: "remove", row: 1 }), /script changed/);
});
