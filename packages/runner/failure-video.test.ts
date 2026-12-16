import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser } from "playwright";
import { startFailureVideo } from "./failure-video.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

test("video is published after the context closes and discarded when no destination is supplied", async () => {
  const runs = fileURLToPath(new URL("../../runs", import.meta.url));
  await mkdir(runs, { recursive: true });
  const output = await mkdtemp(join(runs, "video-unit-"));
  let saves = 0;
  const browser = { async newContext(options: { recordVideo: { dir: string } }) {
    let closed = false;
    return {
      async newPage() {
        await writeFile(join(options.recordVideo.dir, "private.webm"), "temporary source");
        return { video: () => ({ async saveAs(path: string) {
          assert.ok(closed);
          saves++;
          await writeFile(path, "WebM fixture");
        } }) };
      },
      async close() { closed = true; }
    };
  } } as unknown as Browser;
  try {
    const first = await startFailureVideo(browser, output);
    assert.ok("finish" in first);
    const dest = join(output, "evidence", "attempt", "failure.webm");
    assert.deepEqual(await first.finish(dest), { saved: true, issue: undefined });
    assert.equal(await readFile(dest, "utf8"), "WebM fixture");
    const next = await startFailureVideo(browser, output);
    assert.ok("finish" in next);
    assert.equal((await next.finish()).saved, false);
    assert.equal(saves, 1);
    assert.deepEqual(await readdir(join(output, "evidence")), ["attempt"]);
  } finally { if (dirname(output) === runs) await rm(output, { recursive: true, force: true }); }
});

test("video setup failure closes a partially opened context and removes its scratch directory", async () => {
  const runs = fileURLToPath(new URL("../../runs", import.meta.url));
  await mkdir(runs, { recursive: true });
  const output = await mkdtemp(join(runs, "video-unavailable-"));
  let closed = false;
  let scratch = "";
  const browser = { async newContext(options: { recordVideo: { dir: string } }) {
    scratch = options.recordVideo.dir;
    return {
      async newPage() { throw new Error("simulated unavailable FFmpeg"); },
      async close() { closed = true; }
    };
  } } as unknown as Browser;
  try {
    const result = await startFailureVideo(browser, output);
    assert.ok("issue" in result);
    assert.match(result.issue, /FFmpeg/);
    assert.ok(closed);
    await assert.rejects(access(scratch), { code: "ENOENT" });
  } finally { if (dirname(output) === runs) await rm(output, { recursive: true, force: true }); }
});
