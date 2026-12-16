import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createProject } from "./create-project.ts";
import { StudioSession } from "./session.ts";
import { changeGit, gitStatus } from "./git.ts";
import type { GitState } from "./git.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const runs = fileURLToPath(new URL("../../runs/", import.meta.url));
function command(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trimEnd();
}
function repo(state: GitState) {
  if (state.kind !== "repository") throw new Error("Expected an independent project repository.");
  return state;
}
async function fixture(work: (folder: string, root: string, session: StudioSession) => Promise<void>) {
  await mkdir(runs, { recursive: true });
  const folder = await mkdtemp(join(runs, "git-team-"));
  const previous = { GIT_CEILING_DIRECTORIES: process.env.GIT_CEILING_DIRECTORIES, GIT_ALLOW_PROTOCOL: process.env.GIT_ALLOW_PROTOCOL };
  process.env.GIT_CEILING_DIRECTORIES = folder;
  process.env.GIT_ALLOW_PROTOCOL = "file";
  try {
    const root = await createProject(folder, "Tester", "https://fixture.test");
    const session = new StudioSession();
    await session.openProject(root);
    await work(folder, root, session);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}
function author(root: string) {
  command(root, "config", "--local", "user.name", "Fixture QA");
  command(root, "config", "--local", "user.email", "qa@example.invalid");
}
async function initial(root: string, studio: StudioSession) {
  const empty = repo(await studio.changeGit({ kind: "init" }));
  author(root);
  const staged = repo(await studio.changeGit({ kind: "stage", revision: empty.revision, paths: empty.changes.map(c => c.path) }));
  return repo(await studio.changeGit({ kind: "commit", revision: staged.revision, message: "Initial project" }));
}
async function team(folder: string, root: string, studio: StudioSession) {
  await initial(root, studio);
  command(root, "branch", "-M", "main");
  const remote = join(folder, "shared.bundle");
  const peer = join(folder, "Developer");
  command(root, "bundle", "create", remote, "main");
  command(folder, "clone", "--branch", "main", remote, peer); author(peer);
  command(root, "remote", "add", "origin", remote);
  command(root, "fetch", "origin");
  command(root, "branch", "--set-upstream-to=origin/main", "main");
  return peer;
}
async function savePeer(peer: string, filename: string, content: string) {
  await writeFile(join(peer, filename), content);
  command(peer, "add", "-f", "--", filename); command(peer, "commit", "-m", "Fixture update");
  command(peer, "bundle", "create", join(peer, "..", "shared.bundle"), "main");
}

test("an open Studio project can initialize, stage and commit a selected version with ignored reports excluded", () => fixture(async (_folder, root, studio) => {
  assert.equal((await studio.gitStatus()).kind, "none");
  const clean = await initial(root, studio);
  assert.deepEqual(clean.changes, []);
  const path = "Test Cases/حفظ [v2].ts";
  await writeFile(join(root, path), "first\n");
  await writeFile(join(root, "Reports", "private.json"), "{}");
  const before = repo(await studio.gitStatus());
  assert.deepEqual(before.changes.map(c => c.path), [path]);
  const staged = repo(await studio.changeGit({ kind: "stage", revision: before.revision, paths: [path] }));
  await writeFile(join(root, path), "later edit\n");
  const changed = repo(await studio.gitStatus());
  assert.deepEqual([changed.changes[0].staged, changed.changes[0].worktree], ["A", "M"]);
  await assert.rejects(studio.changeGit({ kind: "commit", revision: staged.revision, message: "stale" }), /Refresh/);
  const done = repo(await studio.changeGit({ kind: "commit", revision: changed.revision, message: "Save reviewed test" }));
  assert.equal(command(root, "show", "HEAD:" + path), "first");
  assert.equal(await readFile(join(root, path), "utf8"), "later edit\n");
  assert.deepEqual(done.changes.map(c => c.worktree), ["M"]);
  await assert.rejects(studio.changeGit({ kind: "stage", revision: done.revision, paths: ["../other"] }), /Choose changed files/);
}));

test("unstaging preserves files before and after the initial commit, including deletions", () => fixture(async (_folder, root, studio) => {
  const empty = repo(await studio.changeGit({ kind: "init" }));
  const p = "project.studio.json";
  await studio.changeGit({ kind: "stage", revision: empty.revision, paths: [p] });
  const updated = (await readFile(join(root, p), "utf8")).trimEnd() + "\n\n";
  await writeFile(join(root, p), updated);
  const edited = repo(await studio.gitStatus());
  const undone = repo(await studio.changeGit({ kind: "unstage", revision: edited.revision, paths: [p] }));
  assert.equal(undone.changes.find(c => c.path === p)?.worktree, "?");
  assert.equal(await readFile(join(root, p), "utf8"), updated);
  author(root);
  command(root, "add", "."); command(root, "commit", "-m", "Initial project");
  const path = "Test Cases/.gitkeep";
  await rm(join(root, path));
  const deleted = repo(await studio.gitStatus());
  const next = repo(await studio.changeGit({ kind: "stage", revision: deleted.revision, paths: [path] }));
  const last = repo(await studio.changeGit({ kind: "unstage", revision: next.revision, paths: [path] }));
  assert.equal(last.changes.find(c => c.path === path)?.worktree, "D");
  await assert.rejects(readFile(join(root, path)), { code: "ENOENT" });
}));

test("a nested project cannot initialize, stage or commit in its containing repository", () => fixture(async (folder, root, _studio) => {
  command(folder, "init", "--quiet");
  process.env.GIT_CEILING_DIRECTORIES = runs;
  assert.equal((await gitStatus(root)).kind, "parent");
  await assert.rejects(changeGit(root, { kind: "init" }), /outside an existing/);
  await assert.rejects(changeGit(root, { kind: "stage", revision: "", paths: ["Tester/project.studio.json"] }), /own repository/);
  assert.equal(command(folder, "diff", "--cached", "--name-only"), "");
}));

test("a local teammate's commit fast-forwards through the Studio session and refreshes discovered cases", () => fixture(async (folder, root, studio) => {
  const peer = await team(folder, root, studio);
  const path = "Test Cases/New example.ts";
  await savePeer(peer, path, "export default async function test() {}\n");
  const state = repo(await studio.gitStatus());
  const pulled = repo(await studio.changeGit({ kind: "pull", revision: state.revision }));
  assert.equal(pulled.head, command(peer, "rev-parse", "HEAD"));
  assert.notEqual(pulled.head, state.head);
  assert.equal(pulled.upstream, "origin/main");
  assert.ok((await studio.refreshProject()).cases.includes("New example.ts"));
  assert.equal(repo(await studio.changeGit({ kind: "pull", revision: pulled.revision })).head, pulled.head);
}));

test("a merge conflict stays visible and Studio leaves its files and index untouched", () => fixture(async (_folder, root, studio) => {
  await initial(root, studio);
  command(root, "branch", "-M", "main");
  command(root, "checkout", "-b", "peer");
  const path = "Test Cases/.gitkeep";
  await writeFile(join(root, path), "peer\n");
  command(root, "commit", "-am", "Peer edit");
  command(root, "checkout", "main");
  await writeFile(join(root, path), "local\n");
  command(root, "commit", "-am", "Local edit");
  assert.throws(() => command(root, "merge", "peer"));
  const conflicted = repo(await studio.gitStatus());
  assert.equal(conflicted.operation, "merge");
  assert.deepEqual(conflicted.changes, [{ path, staged: "U", worktree: "U", conflict: true }]);
  const index = command(root, "ls-files", "--unmerged");
  const worktree = await readFile(join(root, path), "utf8");
  await assert.rejects(studio.changeGit({ kind: "stage", revision: conflicted.revision, paths: [path] }), /conflict resolution/);
  assert.equal(command(root, "ls-files", "--unmerged"), index);
  assert.equal(await readFile(join(root, path), "utf8"), worktree);
}));

test("pull refuses local edits and divergent history while preserving both local files and HEAD", () => fixture(async (folder, root, studio) => {
  const peer = await team(folder, root, studio);
  await savePeer(peer, "remote.txt", "peer");
  await writeFile(join(root, "local.txt"), "mine");
  const dirty = repo(await studio.gitStatus());
  await assert.rejects(studio.changeGit({ kind: "pull", revision: dirty.revision }), /local changes/);
  command(root, "add", "local.txt"); command(root, "commit", "-m", "Local update");
  const clean = repo(await studio.gitStatus());
  await assert.rejects(studio.changeGit({ kind: "pull", revision: clean.revision }), /diverged/);
  const after = repo(await studio.gitStatus());
  assert.equal(after.head, clean.head);
  assert.deepEqual([after.ahead, after.behind, await readFile(join(root, "local.txt"), "utf8")], [1, 1, "mine"]);
}));

test("pull preserves an ignored local result file even when the upstream begins tracking its path", () => fixture(async (folder, root, studio) => {
  const peer = await team(folder, root, studio);
  await mkdir(join(peer, "Reports"), { recursive: true });
  await savePeer(peer, "Reports/comparison.json", "theirs");
  await writeFile(join(root, "Reports/comparison.json"), "mine");
  const state = repo(await studio.gitStatus());
  await assert.rejects(studio.changeGit({ kind: "pull", revision: state.revision }), /preserve local files/);
  assert.equal(repo(await studio.gitStatus()).head, state.head);
  assert.equal(await readFile(join(root, "Reports/comparison.json"), "utf8"), "mine");
}));
