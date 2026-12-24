import { afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import postgres from "postgres";
import { checkTextIndexes } from "../src/db/text-index-check";

/**
 * The step a start runs before anything else opens the database (`scripts/check-text-indexes.ts`).
 *
 * Against real databases, each made here and dropped here. ICU rather than the operating system's
 * locales, because every PostgreSQL build we use has ICU and not every machine has `en_US.utf8`; the
 * step treats the two alike.
 */
const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

const made: string[] = [];

function connect(database: string) {
  const to = new URL(url as string);
  to.pathname = `/${database}`;
  return postgres(to.toString(), { max: 1, onnotice: () => {} });
}

async function on<T>(
  database: string,
  work: (sql: postgres.Sql) => Promise<T>,
): Promise<T> {
  const sql = connect(database);
  try {
    return await work(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

const home = () => new URL(url as string).pathname.slice(1);
const check = (
  database: string,
  options: Parameters<typeof checkTextIndexes>[1] = {},
) => checkTextIndexes(url as string, { only: [database], ...options });

async function makeDatabase() {
  const name = `text_index_${randomUUID().replaceAll("-", "")}`;
  await on(home(), (sql) =>
    sql.unsafe(
      `create database ${name} template template0 encoding 'UTF8' lc_collate 'C' lc_ctype 'C' locale_provider icu icu_locale 'en-US'`,
    ),
  );
  made.push(name);
  return name;
}

/** What a database looks like after its image moved to other sorting rules. */
const markAsOlder = (name: string) =>
  on(
    home(),
    (sql) =>
      sql`update pg_database set datcollversion = 'older' where datname = ${name}`,
  );

const isCurrent = (name: string) =>
  on(home(), async (sql) => {
    const [row] = await sql`
      select datcollversion = pg_database_collation_actual_version(oid) as current
      from pg_database where datname = ${name}`;
    return row?.current as boolean;
  });

/** The file each index is in: a rebuild always moves it to another. */
const files = (name: string) =>
  on(name, async (sql) =>
    Object.fromEntries(
      (
        await sql`select relname, pg_relation_filenode(oid) as file from pg_class
          where relkind = 'i' and relnamespace = 'public'::regnamespace`
      ).map((row) => [row.relname as string, Number(row.file)]),
    ),
  );

/**
 * People whose unique index is really sorted by other rules than the database's: built in byte
 * order, then declared to be in the database's own order.
 */
async function withWronglySortedIndex() {
  const name = await makeDatabase();
  await on(name, async (sql) => {
    await sql.unsafe(`
      create table people (id serial primary key, email text not null, age int);
      create unique index people_email on people (email collate "C");
      create index people_age on people (age);
      create index people_lower on people (lower(email));
      insert into people (email, age)
        select (case when n % 2 = 0 then 'a' else 'B' end) || n, n from generate_series(1, 3000) n;
      update pg_index set indcollation = '100'::oidvector where indexrelid = 'people_email'::regclass;
      update pg_attribute set attcollation = 100 where attrelid = 'people_email'::regclass;
    `);
  });
  await markAsOlder(name);
  return name;
}

/** How many people a search by email finds, going through the index as a large table would. */
const found = (name: string) =>
  on(name, async (sql) => {
    await sql.unsafe("set enable_seqscan = off; set enable_bitmapscan = off");
    let count = 0;
    for (const email of ["a2", "B3", "a1500", "B1501", "a3000", "B2999"]) {
      count += (await sql`select 1 from people where email = ${email}`).length;
    }
    return count;
  });

afterEach(async () => {
  for (const name of made.splice(0)) {
    await on(home(), (sql) =>
      sql.unsafe(`drop database if exists ${name} with (force)`),
    );
  }
});

suite("the text index check", () => {
  test("does nothing to a database whose sorting rules have not changed", async () => {
    const name = await makeDatabase();
    await on(name, (sql) =>
      sql.unsafe("create table notes (id int primary key, body text unique)"),
    );
    const before = await files(name);

    const result = await check(name);

    expect(result).toEqual({ status: "ok", rebuilt: 0, problems: [] });
    expect(await files(name)).toEqual(before);
  });

  test("puts a wrongly sorted index right, then records the new rules", async () => {
    const name = await withWronglySortedIndex();
    const before = await files(name);
    expect(await found(name)).toBeLessThan(6);

    const result = await check(name);

    expect(result).toEqual({ status: "rebuilt", rebuilt: 2, problems: [] });
    expect(await found(name)).toBe(6);
    expect(await isCurrent(name)).toBe(true);
    const after = await files(name);
    expect(after.people_lower).not.toBe(before.people_lower);
    // Numbers have no sorting rules, so their indexes are left alone.
    expect(after.people_age).toBe(before.people_age);
    expect(after.people_pkey).toBe(before.people_pkey);
    // The next start has nothing to do.
    expect((await check(name)).status).toBe("ok");
  });

  test("lets a new database be made from a template again", async () => {
    const template = await makeDatabase();
    await markAsOlder(template);
    const copy = `text_index_${randomUUID().replaceAll("-", "")}`;
    const create = () =>
      on(home(), (sql) =>
        sql.unsafe(`create database ${copy} template ${template}`),
      );
    await expect(create()).rejects.toThrow(/collation version mismatch/);

    await check(template);

    await create();
    made.push(copy);
  });

  test("keeps every row when a unique index finds duplicates, and says where", async () => {
    const name = await withWronglySortedIndex();
    await on(name, (sql) =>
      sql.unsafe(`
        update pg_index set indisready = false where indexrelid = 'people_email'::regclass;
        insert into people (email, age) values ('a2', 9999);
        update pg_index set indisready = true where indexrelid = 'people_email'::regclass;
      `),
    );
    const before = await files(name);

    const result = await check(name);

    expect(result.status).toBe("attention");
    expect(result.problems).toEqual([
      {
        database: name,
        reason: "duplicates",
        table: "public.people",
        index: "public.people_email",
      },
    ]);
    // The other index is still put right, and nothing is recorded as finished.
    expect((await files(name)).people_lower).not.toBe(before.people_lower);
    expect(await isCurrent(name)).toBe(false);
    const rows = await on(name, (sql) => sql`select id from people`);
    expect(rows.length).toBe(3001);

    // Once a person has decided which of the two stays, the next start finishes by itself.
    await on(
      name,
      (sql) => sql`update people set email = 'a2-2' where age = 9999`,
    );
    expect((await check(name)).status).toBe("rebuilt");
    expect(await found(name)).toBe(6);
    expect(await isCurrent(name)).toBe(true);
  });

  test("records nothing when it could not finish, and finishes the next time", async () => {
    const name = await withWronglySortedIndex();
    const holder = connect(name);
    try {
      const held = await holder.reserve();
      await held`begin`;
      await held`lock table people in row exclusive mode`;
      const result = await check(name, { lockTimeoutMs: 200 });
      expect(result.status).toBe("attention");
      expect(result.problems[0]?.reason).toBe("unfinished");
      expect(await isCurrent(name)).toBe(false);
      await held`rollback`;
      held.release();
    } finally {
      await holder.end({ timeout: 5 });
    }
    expect((await check(name)).status).toBe("rebuilt");
    expect(await isCurrent(name)).toBe(true);
  });

  test("two starts at once do the work once", async () => {
    const name = await withWronglySortedIndex();
    const results = await Promise.all([check(name), check(name), check(name)]);
    expect(results.map((result) => result.status).sort()).toEqual([
      "ok",
      "ok",
      "rebuilt",
    ]);
    expect(await found(name)).toBe(6);
  });

  test("an index sorted by a named collation is put right with the rest", async () => {
    const name = await makeDatabase();
    await on(name, (sql) =>
      sql.unsafe(`
        create table places (name text collate "en-x-icu");
        create index places_name on places (name);
        update pg_collation set collversion = 'older' where collname = 'en-x-icu';
      `),
    );
    await markAsOlder(name);
    const before = await files(name);

    expect((await check(name)).status).toBe("rebuilt");

    expect((await files(name)).places_name).not.toBe(before.places_name);
    const [row] = await on(
      name,
      (
        sql,
      ) => sql`select collversion = pg_collation_actual_version(oid) as current
        from pg_collation where collname = 'en-x-icu'`,
    );
    expect(row?.current).toBe(true);
  });

  test("a database that cannot be reached never stops the start", async () => {
    const child = Bun.spawn(
      ["bun", "--no-env-file", "scripts/check-text-indexes.ts"],
      {
        cwd: join(import.meta.dir, ".."),
        env: {
          PATH: process.env.PATH ?? "",
          DATABASE_URL: "postgres://nobody:not-a-real-one@127.0.0.1:1/openbot",
          TEXT_INDEX_CHECK_WAIT_MS: "300",
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const said =
      (await new Response(child.stdout).text()) +
      (await new Response(child.stderr).text());
    expect(await child.exited).toBe(0);
    expect(said).toContain('"status":"attention"');
    expect(said).not.toContain("not-a-real-one");
  }, 20_000);
});
