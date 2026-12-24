/**
 * Puts the database's text indexes right after its image moved to other sorting rules.
 *
 * PostgreSQL sorts text by the operating system's rules, and an index on text is stored in that
 * order. A newer database image can carry a newer system; the data stays in its volume, and an index
 * in it may then be in an order the new system does not agree with. A search through it can miss
 * rows, and a unique index can let a second copy in. PostgreSQL only warns. It also refuses to create
 * a database from a template in that state, which would stop Ark Hub's first start.
 *
 * PostgreSQL records which version of the rules a database was built with, so this can tell. When
 * they differ it rebuilds the indexes that depend on them, and only when every one is done records
 * the new version. That order is what makes it safe to stop at any moment: until the last statement
 * the database still says "not done", each rebuild is one statement that either happens or does not,
 * and doing it again harms nothing.
 *
 * It never changes, merges or deletes a row, and never throws: a start goes on whatever it finds.
 */
import postgres from "postgres";

export type TextIndexProblem = {
  database: string;
  /** `duplicates`: two rows hold what must be unique. `unfinished`: anything else; it tries again. */
  reason: "duplicates" | "unfinished";
  table?: string;
  index?: string;
  /** PostgreSQL's error code. Never its text, which can quote what a row holds. */
  code?: string;
};

export type TextIndexCheck = {
  /** `ok`: nothing to do. `rebuilt`: done. `attention`: see `problems`; the next start tries again. */
  status: "ok" | "rebuilt" | "attention";
  rebuilt: number;
  problems: TextIndexProblem[];
};

type Options = {
  /** Only these databases. Every one on the server that this login owns, when left out. */
  only?: string[];
  /** How long to keep trying to connect: a new database answers its health check before it is up. */
  connectWaitMs?: number;
  /** How long one rebuild waits for somebody else who is using the table. */
  lockTimeoutMs?: number;
  onProgress?: (progress: {
    database: string;
    done: number;
    total: number;
  }) => void;
};

/** "Ark text indexes", as a number: one check at a time on a server. */
const LOCK = 7_265_120_812;

const codeOf = (error: unknown) =>
  (error as { code?: string } | undefined)?.code ?? "unknown";

/** `connection`: the server drops the work, and the lock, soon after this process is gone. */
function open(databaseUrl: string, lockTimeoutMs: number, database?: string) {
  const url = new URL(databaseUrl);
  if (database) url.pathname = `/${encodeURIComponent(database)}`;
  return postgres(url.toString(), {
    max: 1,
    onnotice: () => {},
    connection: {
      lock_timeout: lockTimeoutMs,
      statement_timeout: 0,
      client_connection_check_interval: 2_000,
      tcp_keepalives_idle: 10,
      tcp_keepalives_interval: 5,
      tcp_keepalives_count: 3,
    },
  });
}

/** Refused, reset, or still starting: worth another try. A wrong password is not. */
const WORTH_WAITING = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "CONNECTION_CLOSED",
  "CONNECT_TIMEOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "57P03",
  "57P01",
]);

async function untilReady(sql: postgres.Sql, waitMs: number) {
  const until = Date.now() + waitMs;
  for (;;) {
    try {
      await sql`select 1`;
      return;
    } catch (error) {
      if (!WORTH_WAITING.has(codeOf(error)) || Date.now() >= until) throw error;
      await Bun.sleep(250);
    }
  }
}

/** The databases this login owns whose recorded rules are not the ones the server has now. */
async function outdated(sql: postgres.Sql, only?: string[]) {
  const rows = await sql<{ name: string }[]>`
    select datname as name from pg_database
    where datallowconn
      and pg_has_role(current_user, datdba, 'USAGE')
      and datcollversion <> pg_database_collation_actual_version(oid)
    order by datname`;
  return rows
    .map((row) => row.name)
    .filter((name) => !only || only.includes(name));
}

/**
 * Every index that can depend on the rules: one that sorts text by anything but plain byte order,
 * and one with an expression or a condition, which can use the rules without showing it (`lower()`).
 * Not the others: numbers, dates and embeddings sort the same everywhere, and an embedding index is
 * by far the slowest to build. PostgreSQL's own tables use byte order throughout.
 */
const dependentIndexes = (sql: postgres.Sql) => sql<
  { index: string; table: string }[]
>`
  select format('%I.%I', n.nspname, c.relname) as index,
         format('%I.%I', tn.nspname, t.relname) as table
  from pg_index i
  join pg_class c on c.oid = i.indexrelid
  join pg_namespace n on n.oid = c.relnamespace
  join pg_class t on t.oid = i.indrelid
  join pg_namespace tn on tn.oid = t.relnamespace
  where c.relkind = 'i'
    and c.relpersistence <> 't'
    and i.indisvalid
    and n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')
    and (
      i.indexprs is not null
      or i.indpred is not null
      or exists (
        select 1 from unnest(i.indcollation::oid[]) as used(id)
        join pg_collation k on k.oid = used.id
        where k.collcollate is distinct from 'C'
          and k.collcollate is distinct from 'POSIX'
      )
    )
  order by pg_relation_size(c.oid), c.oid`;

async function repair(
  databaseUrl: string,
  database: string,
  lockTimeoutMs: number,
  onProgress: Options["onProgress"],
) {
  const problems: TextIndexProblem[] = [];
  let rebuilt = 0;
  const sql = open(databaseUrl, lockTimeoutMs, database);
  try {
    const indexes = await dependentIndexes(sql);
    for (const { index, table } of indexes) {
      onProgress?.({ database, done: rebuilt, total: indexes.length });
      try {
        await sql.unsafe(`reindex index ${index}`);
        rebuilt += 1;
      } catch (error) {
        const code = codeOf(error);
        if (code === "23505") {
          problems.push({ database, reason: "duplicates", table, index });
          continue;
        }
        problems.push({ database, reason: "unfinished", table, index, code });
        // Somebody using this one table says nothing about the next. No room or no server does.
        if (code !== "55P03" && code !== "40P01") break;
      }
    }
    if (problems.length === 0) {
      const named = await sql<{ name: string }[]>`
        select format('%I.%I', n.nspname, k.collname) as name
        from pg_collation k join pg_namespace n on n.oid = k.collnamespace
        where k.collversion <> pg_collation_actual_version(k.oid)`;
      for (const { name } of named) {
        await sql.unsafe(`alter collation ${name} refresh version`);
      }
      // Last, because this is what says the work is done.
      await sql`alter database ${sql(database)} refresh collation version`;
    }
  } catch (error) {
    problems.push({ database, reason: "unfinished", code: codeOf(error) });
  } finally {
    await sql.end({ timeout: 5 }).catch(() => {});
  }
  return { rebuilt, problems };
}

export async function checkTextIndexes(
  databaseUrl: string,
  options: Options = {},
): Promise<TextIndexCheck> {
  const { only, connectWaitMs = 60_000, lockTimeoutMs = 60_000 } = options;
  const problems: TextIndexProblem[] = [];
  let rebuilt = 0;
  let worked = false;
  let sql: postgres.Sql | undefined;
  try {
    // No limit on waiting for the lock: whoever holds it is doing this very work.
    sql = open(databaseUrl, 0);
    await untilReady(sql, connectWaitMs);
    if ((await outdated(sql, only)).length > 0) {
      await sql`select pg_advisory_lock(${LOCK})`;
      // Asked again: another start may have finished the work while this one waited.
      for (const database of await outdated(sql, only)) {
        worked = true;
        const result = await repair(
          databaseUrl,
          database,
          lockTimeoutMs,
          options.onProgress,
        );
        rebuilt += result.rebuilt;
        problems.push(...result.problems);
      }
    }
  } catch (error) {
    problems.push({ database: "", reason: "unfinished", code: codeOf(error) });
  } finally {
    // Closing the connection is what lets the lock go.
    await sql?.end({ timeout: 5 }).catch(() => {});
  }
  const status = problems.length > 0 ? "attention" : worked ? "rebuilt" : "ok";
  return { status, rebuilt, problems };
}

/** What a person is told. No value from a row: a log is read by more people than the table is. */
export function describeProblem(problem: TextIndexProblem): string {
  if (problem.reason === "duplicates") {
    return `Two or more rows of ${problem.table} hold the same value where only one may (${problem.index}, database ${problem.database}). Nothing was deleted and ArkAgent starts as usual, but a search there can miss a row until one of them is changed. The next start then finishes by itself.`;
  }
  const where = problem.index
    ? ` at ${problem.index}, database ${problem.database}`
    : problem.database
      ? `, database ${problem.database}`
      : "";
  return `The database's text indexes could not all be checked (${problem.code}${where}). Nothing was lost and ArkAgent starts as usual; the next start tries again.`;
}
