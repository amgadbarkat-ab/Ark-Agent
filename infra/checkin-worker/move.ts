/**
 * Moving blackark.uk's check-in data between one.com's SQLite file and the Worker's D1 (Move 2). Runs
 * on the operator's own computer; the files hold customer data and never leave it. See README.md.
 *
 *   bun infra/checkin-worker/move.ts to-d1   checkins.sqlite import.sql   one.com's file -> SQL for D1
 *   bun infra/checkin-worker/move.ts compare checkins.sqlite export.sql   is D1 (its export) the same?
 *   bun infra/checkin-worker/move.ts to-php  export.sql checkins.sqlite   the way back: D1's rows into
 *                                          one.com's own file as it is now, its audit copy untouched
 *
 * What goes: every table of the check-in, column by column. What stays: the audit copy (it keeps
 * living on one.com), the nonces and limits of the last hour, and sign-in failures; the Worker starts
 * those empty. A table or column this script does not know stops it, so nothing is left behind unseen.
 * It prints table names and counts, never a value.
 */
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { migrate } from "./standins";

/** Left where they are, or empty on the other side. */
export const LEFT = new Set([
  "admin_sessions",
  "audit_copy",
  "audit_copy_nonces",
  "board_nonces",
  // Made by the check-in of 22 Dec 2026 only; nothing writes it any more.
  "chat_unverified",
  "export_nonces",
  "login_failures",
  "mail_failures",
  "mail_nonces",
  "mail_sends",
  "maintenance",
  "password_mails",
  "priority_requests",
  "renew_requests",
  "request_log",
  "servers_requests",
  "stripe_events_open",
  "support_reply_reads",
  "support_requests",
  "support_unverified",
  "team_requests",
  "topup_open",
]);

/** Made by the check-in until 17 Nov 2026 for a function since taken out. Left behind, if empty. */
const UNUSED = new Set(["skroutz_events", "skroutz_inboxes"]);

type Value = string | number | bigint | null | Uint8Array;

const names = (db: Database) =>
  (
    db
      .query(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations' ORDER BY name",
      )
      .all() as { name: string }[]
  ).map((row) => row.name);

const columns = (db: Database, table: string) =>
  (db.query(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map(
    (row) => row.name,
  );

/** The Worker's own schema, from migrations/. */
function schema(): Database {
  const db = new Database(":memory:");
  migrate(db);
  return db;
}

/** The tables and columns to move, or an error naming what this script does not know. */
export function plan(source: Database): Array<[string, string[]]> {
  const target = schema();
  const known = new Set(names(target));
  const moved: Array<[string, string[]]> = [];
  for (const table of names(source)) {
    if (LEFT.has(table)) continue;
    if (UNUSED.has(table)) {
      if (source.query(`SELECT 1 FROM "${table}" LIMIT 1`).get())
        throw new Error(`${table} is no longer used, but has rows.`);
      continue;
    }
    if (!known.has(table)) throw new Error(`Unknown table: ${table}.`);
    const there = new Set(columns(target, table));
    const here = columns(source, table);
    const extra = here.filter((column) => !there.has(column));
    if (extra.length > 0)
      throw new Error(`Unknown column in ${table}: ${extra.join(", ")}.`);
    moved.push([table, here]);
  }
  return moved;
}

function literal(value: Value): string {
  if (value === null) return "NULL";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("A number that is not one.");
    return String(value);
  }
  if (typeof value === "bigint") return String(value);
  if (typeof value === "string") {
    if (value.includes("\0")) throw new Error("A text with a NUL in it.");
    return `'${value.replaceAll("'", "''")}'`;
  }
  return `X'${Buffer.from(value).toString("hex")}'`;
}

/** One.com's rows as INSERTs, one a line. D1 takes statements of up to 100 KB. */
export function toSql(source: Database): string {
  const lines: string[] = [];
  for (const [table, cols] of plan(source)) {
    const list = cols.map((column) => `"${column}"`).join(", ");
    for (const row of source
      .query(`SELECT ${list} FROM "${table}"`)
      .values() as Value[][]) {
      const line = `INSERT INTO "${table}" (${list}) VALUES (${row.map(literal).join(", ")});`;
      if (Buffer.byteLength(line) > 99_000)
        throw new Error(`A row in ${table} is too large for one statement.`);
      lines.push(line);
    }
  }
  return `${lines.join("\n")}\n`;
}

/** Runs an SQL file (D1's export, or the import above) into an empty database. */
export function load(sql: string, withSchema: boolean): Database {
  const db = withSchema ? schema() : new Database(":memory:");
  db.exec("PRAGMA foreign_keys = OFF");
  db.exec(sql);
  return db;
}

/** Per table: how many rows, and one fingerprint over all of them whatever their order. */
export function fingerprints(
  db: Database,
  tables: Array<[string, string[]]>,
): Map<string, { rows: number; hash: string }> {
  const found = new Map<string, { rows: number; hash: string }>();
  for (const [table, cols] of tables) {
    const list = cols.map((column) => `"${column}"`).join(", ");
    const rows = (
      db.query(`SELECT ${list} FROM "${table}"`).values() as Value[][]
    )
      .map((row) => row.map(literal).join("|"))
      .sort();
    found.set(table, {
      rows: rows.length,
      hash: createHash("sha256").update(rows.join("\n")).digest("hex"),
    });
  }
  return found;
}

/** Whether both hold the same rows; one line per table to read. */
export function compare(
  source: Database,
  other: Database,
): { same: boolean; lines: string[] } {
  const tables = plan(source);
  const a = fingerprints(source, tables);
  const b = fingerprints(other, tables);
  let same = true;
  const lines = tables.map(([table]) => {
    const x = a.get(table);
    const y = b.get(table);
    const ok = x?.rows === y?.rows && x?.hash === y?.hash;
    if (!ok) same = false;
    return `${ok ? "same     " : "DIFFERENT"} ${table}: ${x?.rows} and ${y?.rows} rows`;
  });
  return { same, lines };
}

/**
 * What D1 has and one.com's file does not: the PHP makes many tables only when it first needs them,
 * and an older file may lack a column.
 */
function complete(d1: Database, file: Database): void {
  const wanted = schema();
  const there = new Set(names(file));
  for (const [table, cols] of plan(d1)) {
    if (!there.has(table)) {
      const made = wanted
        .query(
          "SELECT sql FROM sqlite_master WHERE tbl_name = ? AND sql IS NOT NULL ORDER BY type = 'table' DESC",
        )
        .all(table) as { sql: string }[];
      for (const { sql } of made) file.exec(sql);
      continue;
    }
    const has = new Set(columns(file, table));
    for (const column of cols.filter((name) => !has.has(name))) {
      const about = (
        wanted.query(`PRAGMA table_info("${table}")`).all() as {
          name: string;
          type: string;
          notnull: number;
          dflt_value: string | null;
        }[]
      ).find((one) => one.name === column);
      file.exec(
        `ALTER TABLE "${table}" ADD COLUMN "${column}" ${about?.type ?? ""}${about?.notnull ? " NOT NULL" : ""}${about?.dflt_value ? ` DEFAULT ${about.dflt_value}` : ""}`,
      );
    }
  }
}

/** D1's rows in place of one.com's own, table by table, all or nothing; what stayed there stays. */
export function backInto(
  d1: Database,
  file: Database,
): { same: boolean; lines: string[] } {
  let result = { same: false, lines: [] as string[] };
  const work = file.transaction(() => {
    complete(d1, file);
    for (const [table] of plan(d1)) file.exec(`DELETE FROM "${table}"`);
    file.exec(toSql(d1));
    result = compare(d1, file);
    if (!result.same) throw new Error("undo");
  });
  try {
    work();
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "undo") throw error;
  }
  return result;
}

function main(args: string[]): number {
  const [command, from, to] = args;
  if (!from || !to || !existsSync(from)) {
    console.error(
      "usage: bun move.ts to-d1 <checkins.sqlite> <import.sql> | compare <checkins.sqlite> <export.sql> | to-php <export.sql> <checkins.sqlite>",
    );
    return 2;
  }
  if (command === "to-d1") {
    const source = new Database(from, { readonly: true });
    const check = source.query("PRAGMA integrity_check").values()[0]?.[0];
    if (check !== "ok") throw new Error("one.com's file is damaged.");
    const sql = toSql(source);
    writeFileSync(to, sql, { mode: 0o600 });
    // Loaded back at once: what will be sent is what is in the file.
    const { same, lines } = compare(source, load(sql, true));
    console.log(lines.join("\n"));
    console.log(same ? "Ready to import." : "NOT THE SAME: do not import.");
    return same ? 0 : 1;
  }
  if (command === "compare") {
    const source = new Database(from, { readonly: true });
    const { same, lines } = compare(
      source,
      load(readFileSync(to, "utf8"), false),
    );
    console.log(lines.join("\n"));
    console.log(same ? "The same." : "NOT THE SAME: do not go on.");
    return same ? 0 : 1;
  }
  if (command === "to-php") {
    if (!existsSync(to))
      throw new Error(`${to}: download one.com's own file first.`);
    const d1 = load(readFileSync(from, "utf8"), false);
    const file = new Database(to);
    const { same, lines } = backInto(d1, file);
    file.close();
    console.log(lines.join("\n"));
    console.log(
      same ? "Ready to upload to one.com." : "NOT THE SAME: nothing changed.",
    );
    return same ? 0 : 1;
  }
  console.error(`Unknown command: ${command}`);
  return 2;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
