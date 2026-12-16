import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fork } from "node:child_process";
import type { ForkOptions } from "node:child_process";
import { fileURLToPath } from "node:url";
import { StudioError } from "../core/model.ts";

export type DataScalar = string | number | boolean;
export type DataRow = Record<string, DataScalar>;

export function projectFileName(name: string, extension: string): string {
  if (typeof name !== "string" || !name.toLowerCase().endsWith(extension) || name.length <= extension.length ||
      /[<>:"/\\|?*\x00-\x1f]/.test(name) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
    throw new StudioError("invalid", "Choose a " + extension + " file in the project folder.");
  }
  return name;
}

export async function readSuiteFile(root: string, directory: string, file: string): Promise<string> {
  try {
    return await readFile(await resolveProjectFile(root, directory, file), "utf8");
  } catch {
    throw new StudioError("invalid", "Could not read the project file " + directory + "/" + file + ".");
  }
}

export async function resolveProjectFile(root: string, directory: string, file: string): Promise<string> {
  const folder = join(root, directory);
  const path = join(folder, file);
  try {
    const folderInfo = await lstat(folder);
    const fileInfo = await lstat(path);
    if (!folderInfo.isDirectory() || folderInfo.isSymbolicLink() || !fileInfo.isFile() || fileInfo.isSymbolicLink()) {
      throw new Error("Not a regular project file.");
    }
    return path;
  } catch {
    throw new StudioError("invalid", "Could not read the project file " + directory + "/" + file + ".");
  }
}

export function parseCsv(source: string): DataRow[] {
  const input = source.replace(/^\uFEFF/, "");
  const lines: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let endedQuote = false;
  const finishCell = () => { row.push(cell); cell = ""; endedQuote = false; };
  const finishRow = () => { finishCell(); lines.push(row); row = []; };
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') { quoted = false; endedQuote = true; }
      else cell += char;
      continue;
    }
    if (char === ",") { finishCell(); continue; }
    if (char === "\r" || char === "\n") {
      if (char === "\r" && input[i + 1] === "\n") i++;
      finishRow();
      continue;
    }
    if (endedQuote || (char === '"' && cell !== "")) throw new StudioError("invalid", "Malformed CSV quoting.");
    if (char === '"') quoted = true;
    else cell += char;
  }
  if (quoted) throw new StudioError("invalid", "Unterminated CSV quotation.");
  if (row.length || cell !== "" || endedQuote) finishRow();
  const header = lines.shift()?.map(part => part.trim());
  if (!header?.length || header.some(column => !column) || new Set(header).size !== header.length) {
    throw new StudioError("invalid", "CSV requires unique, nonempty headers.");
  }
  return lines.map((record, index) => {
    if (record.length !== header.length) throw new StudioError("invalid", "CSV row " + (index + 1) + " does not match the header.");
    return Object.fromEntries(header.map((column, i) => [column, record[i]]));
  });
}

export function parseJsonRows(text: string): DataRow[] {
  let data: unknown;
  try { data = JSON.parse(text); }
  catch { throw new StudioError("invalid", "Data file must contain valid JSON."); }
  if (!Array.isArray(data)) throw new StudioError("invalid", "A JSON data file must contain an array of rows.");
  return data.map((row, index) => {
    if (!row || typeof row !== "object" || Array.isArray(row) ||
        Object.values(row).some(value => (typeof value !== "string" && typeof value !== "boolean" &&
          !(typeof value === "number" && Number.isFinite(value))))) {
      throw new StudioError("invalid", "JSON data row " + (index + 1) + " must be an object of scalar values.");
    }
    return row as DataRow;
  });
}

export async function readSqliteDataRows(root: string, file: string, signal?: AbortSignal): Promise<DataRow[]> {
  const text = await readSuiteFile(root, "Data Files", projectFileName(file, ".json"));
  let config: unknown;
  try { config = JSON.parse(text); }
  catch { throw new StudioError("invalid", "SQLite data source must contain valid JSON."); }
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new StudioError("invalid", "SQLite data source requires a database filename and SELECT query.");
  }
  const { database, query, parameters = [] } = config as Record<string, unknown>;
  if (typeof database !== "string" || typeof query !== "string" || !/^select\b/i.test(query.trim()) || query.includes("\0") ||
      !Array.isArray(parameters) || !parameters.every(value => typeof value === "string" ||
        (typeof value === "number" && Number.isFinite(value)))) {
    throw new StudioError("invalid", "Use one SQLite SELECT with an optional array of text or numeric parameters.");
  }
  const filename = await resolveProjectFile(root, "Data Files", projectFileName(database, ".sqlite"));
  if (signal?.aborted) throw new StudioError("cancelled", "Suite cancelled.");
  return new Promise((resolve, reject) => {
    const options: ForkOptions & { windowsHide: boolean } = {
      execArgv: [], stdio: ["ignore", "ignore", "ignore", "ipc"], windowsHide: true,
      ...(process.versions.electron ? { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } } : {})
    };
    const worker = fork(fileURLToPath(new URL("./sqlite-data.worker.ts", import.meta.url)), [], options);
    function fail(error: StudioError) {
      cleanup();
      reject(error);
      if (worker.pid) worker.kill();
    }
    const abort = () => fail(new StudioError("cancelled", "Suite cancelled."));
    const timer = setTimeout(() => fail(new StudioError("invalid", "The SQLite SELECT exceeded 10 seconds.")), 10_000);
    function cleanup() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
    signal?.addEventListener("abort", abort, { once: true });
    worker.once("message", (message: { rows: DataRow[] } | { reason: string }) => {
      cleanup();
      if ("rows" in message && message.rows.length) resolve(message.rows);
      else if ("rows" in message) reject(new StudioError("invalid", "The selected SQLite query has no rows."));
      else reject(new StudioError("invalid", message.reason));
    });
    worker.once("error", () => fail(new StudioError("blocked", "The SQLite data reader could not start.")));
    worker.once("close", () => {
      cleanup();
      reject(new StudioError("blocked", "The SQLite data reader stopped before returning rows."));
    });
    worker.send({ database: filename, query: query.trim(), parameters }, error => {
      if (error) fail(new StudioError("blocked", "The SQLite query could not be sent to the reader."));
    });
  });
}

export async function readDataRows(root: string, file: string): Promise<DataRow[]> {
  const extension = file.toLowerCase().endsWith(".csv") ? ".csv" : ".json";
  const text = await readSuiteFile(root, "Data Files", projectFileName(file, extension));
  const rows = extension === ".csv" ? parseCsv(text) : parseJsonRows(text);
  if (!rows.length) throw new StudioError("invalid", "The selected data file has no rows.");
  return rows;
}
