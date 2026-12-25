import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newToken, sha256 } from "./accounts";
import { boardRoutes, pathsOf } from "./board-routes";
import { BRAND_ASSETS } from "./brand-assets";
import { PAGES } from "./capabilities";
import { BOARD_ENDPOINTS } from "./coverage";
import type { Sql } from "./sql";
import { openLocalStore } from "./sql-sqlite";
import worker, { type Env } from "./worker";
import type { D1Database, D1PreparedStatement } from "./workers";

/**
 * A key for support cases on the board as it is deployed: the Worker itself, with every part switched
 * on. The routes come from the board's own source, so one that is added is tried here by itself.
 */
const dir = mkdtempSync(join(tmpdir(), "control-board-routes-"));
let sql: Sql & { close(): void };
let env: Env;
const cases = `arkboard_cs_${newToken()}`;
const numbers = `arkboard_ro_${newToken()}`;
/** What the assistant itself gets: the access to case 1. */
const access = `arkboard_ca_${newToken()}`;

/** D1's own calls, over the local store. */
function d1(store: Sql): D1Database {
  type Bound = D1PreparedStatement & { query: string; params: never[] };
  const statement = (query: string, params: never[]): Bound => ({
    query,
    params,
    bind: (...values) => statement(query, values as never[]),
    first: <T>() => store.first<T>(query, ...params),
    all: async <T>() => ({
      results: await store.all<T>(query, ...params),
      success: true,
      meta: {},
    }),
    run: async () => {
      const { changes, lastRowId } = await store.run(query, ...params);
      return {
        results: [],
        success: true,
        meta: { changes, last_row_id: lastRowId },
      };
    },
  });
  return {
    prepare: (query) => statement(query, []),
    batch: async (statements) => {
      await store.batch(
        (statements as Bound[]).map((one) => [one.query, ...one.params]),
      );
      return [];
    },
    exec: async () => undefined,
  };
}

beforeAll(async () => {
  sql = await openLocalStore(join(dir, "board.sqlite"));
  const now = Date.now();
  await sql.run(
    "INSERT INTO accounts (username, role, status, created_at) VALUES ('maria', 'owner', 'active', '2026-12-24')",
  );
  await sql.run(
    "INSERT INTO board_settings (name, value, changed_at, changed_by) VALUES ('assistant-cases', 'on', ?, 'maria')",
    now,
  );
  for (const [table, key, hour] of [
    ["case_keys", cases, "read_hour, reads"],
    ["read_keys", numbers, "used_hour, used"],
  ] as const)
    await sql.run(
      `INSERT INTO ${table} (name, key_hash, created_at, created_by, expires_at, ${hour}) VALUES ('k', ?, ?, 'maria', ?, 0, 0)`,
      sha256(key),
      now,
      now + 3_600_000,
    );
  await sql.run(
    "INSERT INTO cases (customer_id, channel, language, priority, plan, status, subject, sla_due_at, created_at, created_by, updated_at) VALUES ('demo', 'email', 'en', 'normal', 'paid', 'new', 's', 'x', 'x', 'maria', 'x')",
  );
  await sql.run(
    "INSERT INTO case_access (case_number, token_hash, key_id, expires_at) VALUES (1, ?, 1, ?)",
    sha256(access),
    now + 3_600_000,
  );
  const secret = () => newToken();
  env = {
    DB: d1(sql),
    BOARD_PUBLIC_ORIGIN: "https://board.example",
    INTAKE_SECRET: secret(),
    OPERATOR_TOKEN: secret(),
    SUPPORT_WEBHOOK_URL: "https://bot.example/hook",
    SUPPORT_WEBHOOK_SECRET: secret(),
    BOARD_SECRET: secret(),
    STRIPE_WRITE_KEY: "rk_test",
    TRAINING_BUCKET: {} as Env["TRAINING_BUCKET"],
  };
});
afterAll(() => {
  sql.close();
  rmSync(dir, { recursive: true, force: true });
});

async function ask(method: string, path: string, key: string | null) {
  const answer = await worker.fetch(
    new Request(`https://board.example${path}`, {
      method,
      headers: key ? { authorization: `Bearer ${key}` } : {},
      ...(method === "GET" ? {} : { body: "{}" }),
    }),
    env,
  );
  return {
    status: answer.status,
    location: answer.headers.get("location"),
    // Only the sign-in form's own token differs from one look to the next.
    text: (await answer.text()).replace(/name="csrf" value="[^"]*"/, ""),
  };
}

const its = (path: string) => /^\/operator\/cases(\/|$)/.test(path);
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
/** What anybody at all may open: the sign-in page and the files it needs. */
const PUBLIC = [
  "/healthz",
  "/livechat.js",
  "/login",
  "/board.css",
  "/refresh.js",
  "/webauthn.js",
  ...Object.keys(BRAND_ASSETS),
];

describe("a key for support cases, and the access it gives, open support cases only", () => {
  test("the list of routes is the board's own", () => {
    const routes = boardRoutes();
    for (const path of Object.values(PAGES))
      expect(routes).toContain(path.replace(/(.)\/$/, "$1/1"));
    for (const path of [
      "/customers/1/act",
      "/training/sub_1/package",
      "/operator/status",
      "/operator/chats/11111111111111111111111111111111/reply",
      "/intake/chat",
      "/keys",
      "/accounts",
      "/confirm",
    ])
      expect(routes).toContain(path);
    expect(pathsOf(String.raw`^\/x\/(a|b)(\/\d+)?$|^\/y[^/]{2}$`)).toEqual([
      "/x/a",
      "/x/a/1",
      "/x/b",
      "/x/b/1",
      "/y11",
    ]);
  });

  for (const [name, key] of [
    ["key", cases],
    ["access to a case", access],
  ] as const)
    test(`every other route answers as if there were no ${name}, and shows nothing`, async () => {
      const opened = new Set<string>();
      for (const path of boardRoutes().filter((one) => !its(one)))
        for (const method of METHODS) {
          const what = `${method} ${path}`;
          const without = await ask(method, path, null);
          const seen = await ask(method, path, key);
          expect({ what, ...seen }).toEqual({ what, ...without });
          if (seen.status === 200) opened.add(path);
          else if (path !== "/lang" && seen.status === 303)
            expect([what, seen.location]).toEqual([what, "/login"]);
          else if (path !== "/lang")
            expect(seen.status, what).toBeGreaterThanOrEqual(400);
        }
      expect([...opened].filter((path) => !PUBLIC.includes(path))).toEqual([]);
    }, 60_000);

  test("on its own routes the key is needed, and a read-only key is none", async () => {
    const routes = boardRoutes().filter(its);
    expect(routes).toEqual([
      "/operator/cases",
      "/operator/cases/",
      "/operator/cases/1",
      "/operator/cases/1/access",
      "/operator/cases/1/notes",
      "/operator/cases/1/replies",
    ]);
    for (const path of routes)
      for (const method of METHODS)
        for (const key of [null, numbers, env.OPERATOR_TOKEN as string])
          expect([path, (await ask(method, path, key)).status]).toEqual([
            path,
            401,
          ]);
    // Each of the two opens its own part only.
    expect((await ask("GET", "/operator/cases", cases)).status).toBe(200);
    expect((await ask("GET", "/operator/cases/1", cases)).status).toBe(401);
    expect((await ask("GET", "/operator/cases", access)).status).toBe(401);
    expect((await ask("GET", "/operator/cases/1", access)).status).toBe(200);
    expect((await ask("POST", "/operator/cases/1/access", access)).status).toBe(
      401,
    );
  });

  test("every address for another machine has its entry in coverage.ts", () => {
    const machines = new Set(
      boardRoutes()
        .map((path) => /^\/(?:operator|intake)\/[a-z]+/.exec(path)?.[0])
        .filter((path): path is string => !!path),
    );
    expect(Object.keys(BOARD_ENDPOINTS).sort()).toEqual([...machines].sort());
    for (const [path, entry] of Object.entries(BOARD_ENDPOINTS))
      if ("page" in entry) expect(PAGES[entry.page], path).toBeDefined();
      else expect(entry.internal.length, path).toBeGreaterThan(10);
  });
});
