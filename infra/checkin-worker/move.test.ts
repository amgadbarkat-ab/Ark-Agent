/** The data move (move.ts) there and back, the settings converter, and what a forwarded request proves. */
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hmacHex, sha256Hex } from "./crypto";
import { backInto, compare, LEFT, load, plan, toSql } from "./move";
import { migrate } from "./standins";
import { sodiumKeyPair, testWorker } from "./test-helpers";
import { SECRETS } from "./worker";

/** One.com's file: the Worker's schema is the PHP's, with a few awkward values. */
function onecom(): Database {
  const db = new Database(":memory:");
  migrate(db);
  db.exec("CREATE TABLE mail_nonces (nonce TEXT PRIMARY KEY, at INTEGER)");
  const install = db.prepare(
    "INSERT INTO installs (install_id, customer_id, version, status, days_left, ends_at, first_seen, last_seen) VALUES (?, ?, '0.1.77', 'paid', 20, NULL, 'a', 'b')",
  );
  install.run("one", "demo-shop");
  install.run("two", "O'Neill; DROP TABLE installs; --\n«Αθήνα» 🍷");
  db.exec(
    "INSERT INTO phone_ledger (id, customer_id, ref, kind, mils, at) VALUES (41, 'demo-shop', 'r1', 'incoming', -129, 'a')",
  );
  db.exec("INSERT INTO request_log (kind, who, at) VALUES ('x', 'y', 1)");
  return db;
}

describe("moving the data", () => {
  test("everything but the last hour's limits arrives, and the check says so", () => {
    const source = onecom();
    const there = load(toSql(source), true);
    const { same, lines } = compare(source, there);
    expect(same).toBe(true);
    expect(lines).toContain("same      installs: 2 and 2 rows");
    expect(there.query("SELECT COUNT(*) AS n FROM request_log").get()).toEqual({
      n: 0,
    });
    // The next ledger row goes on after the last, as it would have on one.com.
    there.exec(
      "INSERT INTO phone_ledger (customer_id, ref, kind, mils, at) VALUES ('demo-shop', 'r2', 'incoming', -1, 'b')",
    );
    expect(there.query("SELECT MAX(id) AS id FROM phone_ledger").get()).toEqual(
      { id: 42 },
    );
  });

  test("one changed value, one missing row or one new row is found", () => {
    for (const change of [
      "UPDATE installs SET version = '0.1.78' WHERE install_id = 'one'",
      "DELETE FROM installs WHERE install_id = 'one'",
      "INSERT INTO stripe_events VALUES ('evt_1', 'a')",
    ]) {
      const source = onecom();
      const there = load(toSql(source), true);
      there.exec(change);
      expect(compare(source, there).same, change).toBe(false);
    }
  });

  test("a table or column it does not know stops it", () => {
    const table = onecom();
    table.exec("CREATE TABLE surprise (a TEXT)");
    expect(() => plan(table)).toThrow("Unknown table: surprise.");
    const column = onecom();
    column.exec("ALTER TABLE installs ADD COLUMN surprise TEXT");
    expect(() => plan(column)).toThrow("Unknown column in installs: surprise.");
  });

  test("a table that one earlier check-in made does not stop it", () => {
    const source = onecom();
    source.exec(
      "CREATE TABLE chat_unverified (address_hash TEXT NOT NULL, install_id TEXT NOT NULL, at INTEGER NOT NULL)",
    );
    source.exec("INSERT INTO chat_unverified VALUES ('h', 'one', 1)");
    expect(toSql(source)).not.toContain("chat_unverified");
    expect(compare(source, load(toSql(source), true)).same).toBe(true);
  });

  test("the empty tables of a function taken out stay behind; with a row in one, it stops", () => {
    const source = onecom();
    source.exec(
      "CREATE TABLE skroutz_inboxes (id TEXT PRIMARY KEY, customer_id TEXT NOT NULL); CREATE TABLE skroutz_events (id INTEGER PRIMARY KEY AUTOINCREMENT, inbox_id TEXT NOT NULL, received_at TEXT NOT NULL, body TEXT NOT NULL)",
    );
    expect(toSql(source)).not.toContain("skroutz");
    const there = load(toSql(source), true);
    expect(compare(source, there).same).toBe(true);
    // The way back into the same file leaves them as they are.
    expect(backInto(there, source).same).toBe(true);
    source.exec(
      "INSERT INTO skroutz_events (inbox_id, received_at, body) VALUES ('i', 'a', 'an order')",
    );
    expect(() => plan(source)).toThrow(
      "skroutz_events is no longer used, but has rows.",
    );
  });

  test("the way back: D1's data in a file the PHP reads", () => {
    const dir = mkdtempSync(join(tmpdir(), "move-"));
    const exported = join(dir, "export.sql");
    const file = join(dir, "checkins.sqlite");
    // As `wrangler d1 export` writes it: the schema, then the rows.
    const source = onecom();
    const schema = (
      source
        .query(
          "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name != 'mail_nonces' ORDER BY type = 'trigger', type = 'index'",
        )
        .all() as { sql: string }[]
    )
      .map((row) => `${row.sql};`)
      .join("\n");
    writeFileSync(exported, `${schema}\n${toSql(source)}`);
    // One.com's own file as it was at the move: older rows, and the audit copy, which stays.
    const old = new Database(file, { create: true });
    migrate(old);
    old.exec("INSERT INTO stripe_events VALUES ('evt_before', 'a')");
    old.exec(
      "INSERT INTO phone_ledger (id, customer_id, ref, kind, mils, at) VALUES (41, 'demo-shop', 'r1', 'incoming', -1, 'a')",
    );
    const audit = (
      old.query("PRAGMA table_info(audit_copy)").all() as { name: string }[]
    ).map((column) => column.name);
    old.exec(
      `INSERT INTO audit_copy (${audit.join(", ")}) VALUES (${audit.map((name) => (name === "id" ? "1" : "'x'")).join(", ")})`,
    );
    old.close();
    const run = spawnSync(
      "bun",
      [join(import.meta.dir, "move.ts"), "to-php", exported, file],
      { encoding: "utf8" },
    );
    expect(run.stdout).toContain("Ready to upload to one.com.");
    expect(run.stdout).not.toContain("demo-shop");
    const back = new Database(file, { readonly: true });
    expect(compare(source, back).same).toBe(true);
    expect(back.query("SELECT COUNT(*) AS n FROM audit_copy").get()).toEqual({
      n: 1,
    });
  });

  test("the way back into a file that lacks tables and a column makes them first", () => {
    const source = onecom();
    // The PHP makes most tables only when it first needs them.
    const file = new Database(":memory:");
    file.exec(
      "CREATE TABLE installs (install_id TEXT PRIMARY KEY, customer_id TEXT NOT NULL)",
    );
    expect(backInto(source, file).same).toBe(true);
    file.exec(
      "INSERT INTO phone_ledger (customer_id, ref, kind, mils, at) VALUES ('demo-shop', 'r2', 'incoming', -1, 'b')",
    );
    expect(file.query("SELECT MAX(id) AS id FROM phone_ledger").get()).toEqual({
      id: 42,
    });
    // Only what goes back is made, not what is the Worker's own.
    const made = (
      file
        .query("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as { name: string }[]
    ).map((row) => row.name);
    for (const table of LEFT) expect(made).not.toContain(table);
  });

  test("what is left behind is only limits, nonces, sign-ins and the audit copy", () => {
    const db = new Database(":memory:");
    migrate(db);
    const all = (
      db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
        name: string;
      }[]
    ).map((row) => row.name);
    // These two only an earlier or one.com's own check-in makes.
    for (const table of LEFT)
      if (table !== "mail_nonces" && table !== "chat_unverified")
        expect(all).toContain(table);
    for (const kept of [
      "installs",
      "licenses",
      "licenses_issued",
      "stripe_events",
      "phone_accounts",
      "phone_ledger",
      "meter_events",
      "board_outbox",
      "selfserve_trials",
      "signer_grants",
    ])
      expect(LEFT.has(kept), kept).toBe(false);
  });
});

describe("one.com's settings become the Worker's", () => {
  const convert = (config: string) => {
    const file = join(mkdtempSync(join(tmpdir(), "config-")), "config.php");
    writeFileSync(file, `<?php\nreturn ${config};\n`);
    return spawnSync("php", [join(import.meta.dir, "from-config.php"), file], {
      encoding: "utf8",
    });
  };
  const secret = "s".repeat(40);
  const pair = sodiumKeyPair();
  const base = `['forward_secret' => '${secret}', 'mail_secret' => '${secret}', 'signer_secret' => '${secret}', 'signer_admin_token' => '${secret}', 'signer_public_key' => 'pub', 'stripe_webhook_secret' => 'whsec_${secret}', 'relay_secret' => '${secret}', 'buy_link_secret' => '${secret}', 'export_secret' => '${secret}', 'board_secret' => '${secret}', 'selfserve_trial_secret_key' => '${pair.secret}', 'license_secret_key' => 'OLD', 'admin_password_hash' => 'HASH', 'audit_copy_secret' => 'AUDIT', 'license_grace_days' => 7, 'stripe_prices' => ['price_a' => ['plan' => 'team', 'seats' => 1]]`;

  test("each secret by its own name, the rest as one JSON, and nothing that stays or is retired", () => {
    const run = convert(
      `${base}, 'mail_tenant_id' => 'tenant-1', 'mail_client_id' => 'app-1', 'mail_client_secret' => '${secret}']`,
    );
    expect(run.status).toBe(0);
    const out = JSON.parse(run.stdout) as Record<string, string>;
    for (const name of Object.keys(out))
      expect([...Object.keys(SECRETS), "CHECKIN_CONFIG"]).toContain(name);
    expect(out.FORWARD_SECRET).toBe(secret);
    // blackark.uk's emails go through Microsoft on both sides, with the same three.
    expect(out).toMatchObject({
      MAIL_TENANT_ID: "tenant-1",
      MAIL_CLIENT_ID: "app-1",
      MAIL_CLIENT_SECRET: secret,
    });
    const settings = JSON.parse(out.CHECKIN_CONFIG ?? "") as Record<
      string,
      unknown
    >;
    expect(settings).toMatchObject({
      license_grace_days: 7,
      signer_public_key: "pub",
      selfserve_trial_public_key: pair.public,
      mail_url: "https://blackark.uk/checkin/mail/",
    });
    for (const never of ["OLD", "HASH", "AUDIT"])
      expect(run.stdout).not.toContain(never);
    // What it prints for the operator holds names only.
    expect(run.stderr).not.toContain(secret);
  });

  test("it stops at a secret it does not know, and without the new secrets", () => {
    expect(convert(`${base}, 'new_secret' => 'x']`).stderr).toContain(
      "I don't know the setting new_secret",
    );
    expect(
      convert(`${base}]`.replace(/'mail_secret' => '[^']+', /, "")).stderr,
    ).toContain("config.php has no mail_secret.");
  });
});

describe("a request one.com passes on", () => {
  const secret = "forward-secret-for-tests-0123456789abcdef";
  const body = JSON.stringify({
    customerId: "demo-shop",
    installId: "00000000-0000-4000-8000-000000000001",
    version: "0.1.77",
    status: "trial",
    daysLeft: 3,
  });
  async function forwarded(
    t: ReturnType<typeof testWorker>,
    over: {
      address?: string;
      body?: string;
      path?: string;
      time?: number;
    } = {},
  ) {
    const time = String(over.time ?? t.clock.now);
    const signature = await hmacHex(
      secret,
      [
        time,
        "198.51.100.7",
        "https",
        "POST",
        "/checkin/",
        await sha256Hex(body),
      ].join("\n"),
    );
    return t.post(over.path ?? "/checkin/", over.body ?? body, {
      "x-ark-forward-time": time,
      "x-ark-forward-address": over.address ?? "198.51.100.7",
      "x-ark-forward-scheme": "https",
      "x-ark-forward-signature": signature,
    });
  }
  const config = { require_proof: false, forward_secret: secret };

  test("is answered when its signature is right, and refused when anything in it changed", async () => {
    expect((await forwarded(testWorker(config))).status).toBe(204);
    for (const over of [
      { address: "198.51.100.8" },
      { body: body.replace("demo-shop", "demo-other") },
      { path: "/checkin/renew/" },
      { time: testWorker(config).clock.now - 301 },
    ])
      expect((await forwarded(testWorker(config), over)).status).toBe(403);
    expect((await forwarded(testWorker({ require_proof: false }))).status).toBe(
      403,
    );
  });
});

test("wrangler.toml names what the Worker reads, and no secret", () => {
  const toml = readFileSync(join(import.meta.dir, "wrangler.toml"), "utf8");
  for (const line of [
    'name = "blackark-checkin"',
    'binding = "SIGNER"',
    'service = "blackark-signer"',
    'binding = "DB"',
    "keep_vars = true",
  ])
    expect(toml).toContain(line);
  for (const name of Object.keys(SECRETS)) expect(toml).not.toContain(name);
});
