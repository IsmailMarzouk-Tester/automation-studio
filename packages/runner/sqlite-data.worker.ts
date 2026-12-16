import { DatabaseSync } from "node:sqlite";
import type { DataRow } from "./suite-data.ts";

type Job = {
  database: string; query: string; parameters: (string | number)[];
};

function readRows({ database, query, parameters }: Job): DataRow[] {
  const db = new DatabaseSync(database, { readOnly: true, timeout: 3000 });
  try {
    db.exec("PRAGMA query_only = ON; PRAGMA trusted_schema = OFF;");
    const statement = db.prepare(query);
    if (statement.sourceSQL.trim() !== query) throw new Error("Use one SELECT statement per SQLite data source.");
    const columns = statement.columns().map(column => column.name);
    if (!columns.length || columns.some(name => !name.trim()) || new Set(columns).size !== columns.length) {
      throw new Error("SQLite data needs unique, nonempty column names.");
    }
    const rows: DataRow[] = [];
    for (const row of statement.iterate(...parameters)) {
      if (rows.length >= 10_000) throw new Error("SQLite data cannot contain more than 10000 rows.");
      const values = columns.map(column => {
        const value = row[column];
        if (!(typeof value === "string" || (typeof value === "number" && Number.isFinite(value)))) {
          throw new Error("SQLite query results must contain text or finite numbers. Convert NULL and binary values in SQL.");
        }
        return [column, value] as const;
      });
      rows.push(Object.fromEntries(values));
    }
    return rows;
  } finally {
    db.close();
  }
}

process.once("message", (job: Job) => {
  try {
    process.send?.({ rows: readRows(job) });
  } catch (cause) {
    const engineError = cause instanceof Error && "code" in cause;
    process.send?.({ reason: cause instanceof Error && !engineError ? cause.message : "Could not execute the SQLite SELECT." });
  } finally {
    process.disconnect?.();
  }
});
