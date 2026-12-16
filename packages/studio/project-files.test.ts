import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { listTestCases, readTestCase, saveTestCase } from "./project-files.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const runs = fileURLToPath(new URL("../../runs/", import.meta.url));
const original = "\uFEFFexport default async web => {\r\n  await web.click('قديم');\r\n};\r\n";

async function projectFixture(run: (root: string, path: string) => Promise<void>) {
  await mkdir(runs, { recursive: true });
  const root = await mkdtemp(join(runs, "editor-test-"));
  const tests = join(root, "Test Cases");
  const nested = join(tests, "Smoke");
  const path = join(nested, "case.ts");
  await mkdir(nested, { recursive: true });
  await writeFile(path, original);
  try {
    await run(root, path);
  } finally {
    await unlink(path);
    await rmdir(nested);
    await rmdir(tests);
    await rmdir(root);
  }
}

test("lists and opens a nested TypeScript test without losing BOM, Arabic or CRLF", async () => {
  await projectFixture(async (root) => {
    assert.deepEqual(await listTestCases(root), ["Smoke/case.ts"]);
    assert.equal((await readTestCase(root, "Smoke/case.ts")).source, original);
    await assert.rejects(readTestCase(root, "../outside.ts"), /inside the Test Cases folder/);
    await assert.rejects(readTestCase(root, "Smoke\\case.ts"), /inside the Test Cases folder/);
  });
});

test("writes exactly the supplied script and refuses to overwrite later external changes", async () => {
  await projectFixture(async (root, path) => {
    const first = await readTestCase(root, "Smoke/case.ts");
    const source = first.source.replace("قديم", "جديد");
    const saved = await saveTestCase(root, first.id, source, first.revision);
    assert.notEqual(saved.revision, first.revision);
    assert.deepEqual(await readFile(path), Buffer.from(source));
    await writeFile(path, source + "// external edit\r\n");
    await assert.rejects(saveTestCase(root, first.id, source, saved.revision), /changed outside the editor/);
    assert.equal(await readFile(path, "utf8"), source + "// external edit\r\n");
    assert.deepEqual(await readdir(join(root, "Test Cases", "Smoke")), ["case.ts"]);
  });
});

test("concurrent Studio saves commit only one change and clean up their locks", async () => {
  await projectFixture(async (root, path) => {
    const { id, source, revision } = await readTestCase(root, "Smoke/case.ts");
    const changes = await Promise.allSettled([
      saveTestCase(root, id, source + "// first", revision),
      saveTestCase(root, id, source + "// second", revision)
    ]);
    const completed = changes.filter(change => change.status === "fulfilled");
    assert.equal(completed.length, 1);
    assert.equal(await readFile(path, "utf8"), completed[0].value.source);
    assert.deepEqual(await readdir(join(root, "Test Cases", "Smoke")), ["case.ts"]);
  });
});
