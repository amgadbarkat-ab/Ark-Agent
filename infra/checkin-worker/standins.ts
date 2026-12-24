/**
 * Stand-ins for what Cloudflare gives the Worker, for the tests and the twin harness only, never
 * deployed: D1 on a local SQLite file through `bun:sqlite` (part of Bun), and a mailer that writes each message to a folder as the PHP's test
 * outbox did.
 */
import { Database } from "bun:sqlite";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Mailer, NotSent } from "./mail";
import type { D1Database, D1PreparedStatement, D1Result } from "./workers";

type Value = string | number | bigint | boolean | null | Uint8Array;

/** D1's API on one bun:sqlite database: prepare, bind, first, all, run, batch (a transaction). */
export function sqliteD1(db: Database): D1Database {
  const statement = (
    query: string,
    params: Value[] = [],
  ): D1PreparedStatement & { exec(): D1Result } => {
    const exec = (): D1Result => {
      const prepared = db.query(query);
      if (prepared.columnNames.length > 0) {
        const results = prepared.all(...(params as never[])) as unknown[];
        return { results, success: true, meta: { changes: 0, last_row_id: 0 } };
      }
      const result = prepared.run(...(params as never[]));
      return {
        results: [],
        success: true,
        meta: {
          changes: result.changes,
          last_row_id: Number(result.lastInsertRowid),
        },
      };
    };
    return {
      bind: (...values: unknown[]) =>
        statement(
          query,
          values.map((v) =>
            v === undefined
              ? null
              : typeof v === "boolean"
                ? v
                  ? 1
                  : 0
                : (v as Value),
          ),
        ),
      first: async <T>() =>
        ((exec().results[0] as T | undefined) ?? null) as T | null,
      all: async <T>() => exec() as D1Result<T>,
      run: async () => exec(),
      exec,
    };
  };
  return {
    prepare: (query) => statement(query),
    batch: async (statements) =>
      db.transaction(() =>
        statements.map((one) => (one as ReturnType<typeof statement>).exec()),
      )(),
  };
}

const MIGRATIONS = join(import.meta.dir, "migrations");

/** Applies migrations/*.sql in order, as `wrangler d1 migrations apply` does. */
export function migrate(db: Database): void {
  for (const file of readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
  }
}

/** A local D1 with the check-in's schema. */
export function localD1(path: string): { d1: D1Database; db: Database } {
  const db = new Database(path, { create: true });
  db.exec("PRAGMA busy_timeout = 5000");
  migrate(db);
  return { d1: sqliteD1(db), db };
}

/** The PHP's test outbox: `<name>.eml` with "To:", "Subject:", the headers and the body. */
export function outboxMailer(dir: () => string): Mailer {
  return {
    async send(mail) {
      const folder = dir();
      if (folder === "") return;
      try {
        mkdirSync(folder, { recursive: true });
        writeFileSync(
          join(folder, `${mail.name}.eml`),
          `To: ${mail.to}\r\nSubject: ${mail.subject}\r\n${mail.headers}\r\n${mail.body}`,
        );
      } catch {
        // A folder that cannot be written to stands for a mail server that refuses.
        throw new NotSent("the outbox cannot be written to.");
      }
    },
  };
}
