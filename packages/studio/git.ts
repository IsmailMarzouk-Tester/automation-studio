import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { StudioError } from "../core/model.ts";

const execute = promisify(execFile);
type Change = { path: string; staged: string; worktree: string; conflict: boolean };
export type GitState = { kind: "none" | "parent" } | {
  kind: "repository"; branch: string; head: string; upstream: string; ahead: number; behind: number;
  changes: Change[]; operation: string | null; revision: string;
};
export type GitAction = { kind: "init" } | { kind: "pull"; revision: string } |
  { kind: "stage" | "unstage"; revision: string; paths: string[] } | { kind: "commit"; revision: string; message: string };

async function git(root: string, args: string[], timeout = 15_000, input?: string) {
  const env = { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "Never" };
  // Resolve the opened project even when Studio was launched by an unrelated Git process.
  for (const key of Object.keys(env)) {
    if (/^GIT_(DIR|COMMON_DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|PREFIX)$/i.test(key)) delete (env as NodeJS.ProcessEnv)[key];
  }
  try {
    const running = execute("git", ["--no-pager", "--literal-pathspecs", ...args],
      { cwd: root, env, encoding: "utf8", timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
    running.child.stdin?.on("error", () => { /* The process exit conveys an early Git failure. */ });
    running.child.stdin?.end(input);
    return (await running).stdout;
  } catch (error) {
    const e = error as { code?: string | number; stderr?: string; killed?: boolean };
    if (e.code === "ENOENT") throw new StudioError("blocked", "Install Git and reopen Studio to use version control.");
    if (e.killed || e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
      throw new StudioError("blocked", "Git exceeded the time or output limit. Refresh the project status.");
    const stderr = e.stderr ?? "";
    if (args.includes("--show-toplevel") && /not a git repository/.test(stderr)) return "";
    if (/identity unknown|tell me who you are|auto-detect email address/i.test(stderr))
      throw new StudioError("blocked", "Configure your Git author name and email for this project, then commit again.");
    if (/not possible to fast-forward|diverging branches/i.test(stderr)) throw new StudioError("blocked", "The branches diverged. Resolve the branch history with your team before pulling.");
    if (/overwritten by|local changes to the following/i.test(stderr)) throw new StudioError("blocked", "Git stopped to preserve local files. Review the working tree before pulling.");
    if (/index\.lock|another git process/i.test(stderr)) throw new StudioError("blocked", "Another Git operation is using this project. Refresh after it finishes.");
    if (/dubious ownership/i.test(stderr)) throw new StudioError("blocked", "Git could not verify ownership of this project.");
    if (args.includes("fetch")) throw new StudioError("blocked", "Could not fetch the configured upstream. Check the remote, connection and Git credentials.");
    throw new StudioError("blocked", "Git could not complete this operation. Review the repository status and Git configuration.");
  }
}

async function ongoing(gitDir: string) {
  const markers = [["MERGE_HEAD", "merge"], ["rebase-merge", "rebase"], ["rebase-apply", "rebase"],
    ["CHERRY_PICK_HEAD", "cherry-pick"], ["REVERT_HEAD", "revert"], ["BISECT_LOG", "bisect"], ["sequencer", "sequencer"]];
  const found = await Promise.all(markers.map(async ([file, name]) => {
    try { await lstat(join(gitDir, file)); return name; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; return null; }
  }));
  return found.find(Boolean) ?? null;
}

function parseStatus(raw: string, operation: string | null): Extract<GitState, {kind: "repository"}> {
  const headers = new Map<string, string>();
  const changes: Change[] = [];
  for (const record of raw.split("\0")) {
    if (!record) continue;
    if (record.startsWith("# ")) {
      const split = record.indexOf(" ", 2);
      headers.set(record.slice(2, split), record.slice(split + 1));
    } else if (record.startsWith("? ")) {
      changes.push({ path: record.slice(2), staged: ".", worktree: "?", conflict: false });
    } else {
      const row = /^(?:1 ([^ ]{2}) (?:[^ ]+ ){6}|u ([^ ]{2}) (?:[^ ]+ ){8})([\s\S]+)$/.exec(record);
      if (!row) throw new StudioError("invalid", "Unrecognized Git status format. Check the installed Git version.");
      const xy = row[1] ?? row[2];
      changes.push({ path: row[3], staged: xy[0], worktree: xy[1], conflict: Boolean(row[2]) });
    }
  }
  const divergence = /^\+(\d+) -(\d+)$/.exec(headers.get("branch.ab") ?? "");
  return { kind: "repository", changes, operation, branch: headers.get("branch.head") ?? "", head: headers.get("branch.oid") ?? "",
    upstream: headers.get("branch.upstream") ?? "", ahead: Number(divergence?.[1] ?? 0), behind: Number(divergence?.[2] ?? 0),
    revision: createHash("sha256").update(raw).update("\0" + (operation ?? "")).digest("hex") };
}

export async function gitStatus(root: string): Promise<GitState> {
  const top = (await git(root, ["rev-parse", "--show-toplevel"])).trimEnd();
  if (!top) return { kind: "none" };
  if (relative(await realpath(root), await realpath(top)) !== "") return { kind: "parent" };
  const [raw, location] = await Promise.all([
    git(root, ["--no-optional-locks", "status", "--porcelain=v2", "--branch", "--no-renames", "--untracked-files=all", "-z"]),
    git(root, ["rev-parse", "--absolute-git-dir"])
  ]);
  return parseStatus(raw, await ongoing(location.trimEnd()));
}

const active = new Set<string>();
export async function changeGit(root: string, action: GitAction): Promise<GitState> {
  const key = await realpath(resolve(root));
  if (active.has(key)) throw new StudioError("blocked", "A Git operation is already running for this project.");
  active.add(key);
  try {
    const state = await gitStatus(key);
    if (action.kind === "init") {
      if (state.kind !== "none") throw new StudioError("invalid", "Initialize only a project outside an existing repository.");
      await git(key, ["init", "--quiet"]);
      return await gitStatus(key);
    }
    if (state.kind !== "repository") throw new StudioError("invalid", "Open a Studio project at its own repository root.");
    if (state.revision !== action.revision) throw new StudioError("invalid", "The Git status changed. Refresh before applying this action.");
    if (state.operation || state.changes.some(c => c.conflict)) throw new StudioError("blocked", "Finish the current merge, rebase or conflict resolution in Git first.");
    switch (action.kind) {
      case "stage":
      case "unstage": {
        const stage = action.kind === "stage";
        const eligible = new Set(state.changes.filter(c => !c.path.endsWith("/") && (stage ? c.worktree : c.staged) !== ".").map(c => c.path));
        if (!Array.isArray(action.paths) || !action.paths.length || action.paths.some(p => !eligible.has(p)))
          throw new StudioError("invalid", "Choose changed files from the current Git status.");
        const paths = [...new Set(action.paths)].join("\0") + "\0";
        const command = stage ? ["add", "-A"] : state.head === "(initial)" ? ["rm", "--cached", "--force"] : ["restore", "--staged"];
        await git(key, [...command, "--pathspec-from-file=-", "--pathspec-file-nul"], 15_000, paths);
        break;
      }
      case "commit":
        if (!state.changes.some(c => c.staged !== ".") || typeof action.message !== "string" || !action.message.trim() ||
            action.message.includes("\0") || action.message.length > 4000)
          throw new StudioError("invalid", "Stage files and enter a commit message of up to 4000 characters.");
        if (state.branch === "(detached)") throw new StudioError("blocked", "Switch to a branch before committing from Studio.");
        await git(key, ["commit", "-m", action.message.trim()]);
        break;
      case "pull": {
        if (!state.upstream || state.head === "(initial)" || state.branch === "(detached)")
          throw new StudioError("invalid", "Set an upstream branch in Git before pulling.");
        if (state.changes.length) throw new StudioError("blocked", "Commit or set aside your local changes before pulling.");
        const ref = "refs/heads/" + state.branch;
        const remote = (await git(key, ["for-each-ref", "--format=%(upstream:remotename)", ref])).trimEnd();
        if (!remote) throw new StudioError("invalid", "The branch has no configured upstream remote.");
        await git(key, ["fetch", "--no-tags", "--no-recurse-submodules", "--", remote], 60_000);
        const current = await gitStatus(key);
        if (current.kind !== "repository" || current.head !== state.head || current.branch !== state.branch ||
            current.upstream !== state.upstream || current.operation || current.changes.length)
          throw new StudioError("invalid", "The project changed during fetch. Refresh and review it before pulling.");
        const commit = (await git(key, ["rev-parse", "--verify", "@{upstream}^{commit}"])).trimEnd();
        await git(key, ["merge", "--ff-only", "--no-autostash", "--no-overwrite-ignore", "--", commit]);
        break;
      }
      default: throw new StudioError("invalid", "Unknown Git operation.");
    }
    return await gitStatus(key);
  } finally { active.delete(key); }
}
