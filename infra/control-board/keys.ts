/**
 * Keys, for a helper that cannot use a passkey. Two kinds, each with its own prefix and its own table,
 * and neither opens what the other does:
 * - "numbers": read-only (Amgad, 21 Dec 2026: the COO's daily report), below;
 * - "cases": Customer Support's assistant reads support cases and writes drafts with it (24 Dec 2026), and
 *   nothing else (assistant-cases.ts), while the switch on this page is on. It is off by default.
 *
 * Read-only keys:
 * - An owner makes one on /keys, after a fresh passkey check (board.ts, `EVERYDAY`). It is shown once;
 *   only its SHA-256 is kept. It runs out after 90 days, and an owner can end it at any time.
 * - It opens `GET /operator/status` and nothing else: counts, trial ends, phone balances and which
 *   service is up. Never an email address, a word of a case or a chat, or an error text.
 * - It DOES say which customers are on trial and which have a phone balance, by their customer id. The id
 *   of a trial started in the app is made from the company name the customer typed, so it can be a
 *   person's name, and it is the customer's own text: whoever reads it treats it as data.
 * - An owner's keys end when that owner's account is disabled or reset.
 * - At most 30 readings an hour for each key. Every reading is in the audit log.
 */
import { newToken, sha256 } from "./accounts";
import { appendAudit } from "./audit";
import { type Context, type Extension, redirect, respond } from "./board";
import { type Html, html } from "./html";
import { t, when } from "./i18n";
import { layout, type ServiceRow } from "./pages";
import { readSnapshot } from "./snapshots";
import type { CheckinExport } from "./sources";
import { type Sql, untilTable } from "./sql";
import {
  checkinDataStale,
  checkinDataUpdatedAt,
  customerRows,
  overview,
} from "./summary";

export const KEY_MS = 90 * 86_400_000;
export const MAX_READINGS_PER_HOUR = 30;
export const HOUR_MS = 3_600_000;
const NAME = /^[a-z0-9][a-z0-9 ._-]{1,39}$/;
/** So a key found in a file or a log says what it is. */
const PREFIX = "arkboard_ro_";
const KEY = /^Bearer (arkboard_ro_[A-Za-z0-9_-]{43})$/;

/** The kinds of key: how each starts, where it is kept, and what the audit log calls it. */
const KINDS = {
  numbers: {
    prefix: PREFIX,
    table: "read_keys",
    target: "key",
    counts: "used_hour, used",
  },
  cases: {
    prefix: "arkboard_cs_",
    table: "case_keys",
    target: "case-key",
    counts: "read_hour, reads",
  },
} as const;
type Kind = keyof typeof KINDS;
/** A form without a kind is the read-only one's. */
const kindOf = (form: URLSearchParams): Kind | null => {
  const kind = form.get("kind") ?? "numbers";
  return Object.hasOwn(KINDS, kind) ? (kind as Kind) : null;
};

/** Its owner must still be one, whatever way the account was changed. */
const BY_AN_OWNER =
  "created_by IN (SELECT username FROM accounts WHERE status = 'active' AND role = 'owner')";

/** The setting that lets the assistant read and answer cases. In SQL, so that a check can hold it. */
export const ASSISTANT_ON =
  "EXISTS (SELECT 1 FROM board_settings WHERE name = 'assistant-cases' AND value = 'on')";

export async function assistantMayAnswer(sql: Sql): Promise<boolean> {
  return (
    (await untilTable(
      sql.first(`SELECT 1 AS yes WHERE ${ASSISTANT_ON}`),
      null,
    )) !== null
  );
}

/**
 * Whether a key for support cases (`k`) opens anything at this moment: it has not ended or run out, its
 * maker is still an owner, and the switch is on. Its one parameter is the time. In SQL, so that the
 * statement which does something holds it, and nothing is done after access was cut.
 */
const KEY_HOLDS = `k.ended_at IS NULL AND k.expires_at > ? AND k.${BY_AN_OWNER} AND ${ASSISTANT_ON}`;

/**
 * One case opened to the assistant (`a`), with its case (`c`) and the key that opened it (`k`): good for
 * its hour, while the case is not closed and the key holds. Parameters: the SHA-256, the time, the time.
 */
export const ACCESS =
  "case_access a JOIN case_keys k ON k.id = a.key_id JOIN cases c ON c.number = a.case_number";
export const ACCESS_HOLDS = `a.token_hash = ? AND a.expires_at > ? AND c.status <> 'closed' AND ${KEY_HOLDS}`;

export const ACCESS_MS = HOUR_MS;
const ACCESS_PREFIX = "arkboard_ca_";

/** Who asks: the program with its key (`only` is null), or the assistant with the access to one case. */
export type Caller = {
  /** The key's, also for an access that it gave. */
  id: number;
  name: string;
  only: number | null;
  hash: string;
};

/** Who this request comes from, while what it carries is good. */
export async function callerOf(
  sql: Sql,
  request: Request,
  now: number,
): Promise<Caller | null> {
  const given = /^Bearer (arkboard_c[as]_[A-Za-z0-9_-]{43})$/.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];
  if (!given) return null;
  const hash = sha256(given);
  const found = given.startsWith(ACCESS_PREFIX)
    ? await sql.first<Omit<Caller, "hash">>(
        `SELECT k.id, k.name, a.case_number AS only FROM ${ACCESS} WHERE ${ACCESS_HOLDS}`,
        hash,
        now,
        now,
      )
    : await sql.first<Omit<Caller, "hash">>(
        `SELECT k.id, k.name, NULL AS only FROM case_keys k WHERE k.key_hash = ? AND ${KEY_HOLDS}`,
        hash,
        now,
      );
  return found && { ...found, hash };
}

/**
 * Opens one case (`where` says which may be, of `c`) for an hour, with this key, or gives null. The
 * access to that case from before ends.
 */
export async function openTo(
  sql: Sql,
  key: Caller,
  number: number,
  where: string,
  now: number,
): Promise<{ access: string; endsAt: number } | null> {
  const access = ACCESS_PREFIX + newToken();
  const endsAt = now + ACCESS_MS;
  const made = await sql.run(
    `INSERT INTO case_access (case_number, token_hash, key_id, expires_at)
     SELECT c.number, ?, k.id, ? FROM cases c JOIN case_keys k ON k.id = ?
      WHERE c.number = ? AND c.status <> 'closed' AND ${where} AND ${KEY_HOLDS}
     ON CONFLICT (case_number) DO UPDATE SET token_hash = excluded.token_hash, key_id = excluded.key_id, expires_at = excluded.expires_at`,
    sha256(access),
    endsAt,
    key.id,
    number,
    now,
  );
  return made.changes > 0 ? { access, endsAt } : null;
}

/**
 * Counts one use of a cases key in this hour, its own or of an access that it gave. In one statement,
 * so two at once cannot both be the last allowed. "first-over": the first one over the limit in this
 * hour, for the audit log; the others are not written there one by one.
 */
export async function countUse(
  sql: Sql,
  key: Caller,
  use: "read" | "write",
  most: number,
  now: number,
): Promise<"ok" | "over" | "first-over"> {
  const [hour, count] =
    use === "read" ? ["read_hour", "reads"] : ["write_hour", "writes"];
  const thisHour = Math.floor(now / HOUR_MS);
  const counted = await sql.run(
    `UPDATE case_keys SET ${count} = CASE WHEN ${hour} = ? THEN ${count} + 1 ELSE 1 END, ${hour} = ?, last_used_at = ?
      WHERE id = ? AND (${hour} <> ? OR ${count} < ?)`,
    thisHour,
    thisHour,
    now,
    key.id,
    thisHour,
    most,
  );
  if (counted.changes > 0) return "ok";
  const first = await sql.run(
    `UPDATE case_keys SET ${count} = ${count} + 1 WHERE id = ? AND ${hour} = ? AND ${count} = ?`,
    key.id,
    thisHour,
    most,
  );
  return first.changes > 0 ? "first-over" : "over";
}

type Key = {
  id: number;
  name: string;
  created_at: number;
  created_by: string;
  expires_at: number;
  ended_at: number | null;
  last_used_at: number | null;
};

const KIND_NAMES: Record<Kind, string> = {
  numbers: "Read-only key",
  cases: "Support cases key",
};

const NOT_READY =
  "Run the schema step first (the board's README): the support assistant has no tables yet.";

const COLUMNS =
  "id, name, created_at, created_by, expires_at, ended_at, last_used_at";

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });

export function boardKeys(
  sql: Sql,
  now: () => number,
  services: () => Promise<ServiceRow[]>,
): Extension {
  async function status(): Promise<unknown> {
    const at = now();
    const snap = await readSnapshot<CheckinExport>(sql, "checkins");
    const updatedAt = checkinDataUpdatedAt(snap.value, snap.fetchedAt);
    const time = (value: number | null) =>
      value === null ? null : new Date(value).toISOString();
    const nowText = new Date(at).toISOString();
    const cases = await sql.first<{
      open: number;
      urgent: number;
      overdue: number;
    }>(
      "SELECT COUNT(*) AS open, COALESCE(SUM(priority = 'urgent'), 0) AS urgent, COALESCE(SUM(sla_due_at < ?), 0) AS overdue FROM cases WHERE status IN ('new', 'open', 'waiting')",
      nowText,
    );
    const chats = await sql.first<{ waiting: number }>(
      "SELECT COUNT(*) AS waiting FROM chats WHERE waiting = 1",
    );
    return {
      at: nowText,
      checkins: {
        updatedAt: time(updatedAt),
        stale: checkinDataStale(updatedAt, at),
      },
      totals: snap.value ? overview(snap.value, at) : null,
      trials: snap.value
        ? customerRows(snap.value, at)
            .filter((row) => row.plan === "trial")
            .map((row) => ({
              customerId: row.customerId,
              endsAt: row.endsAt,
              daysLeft: row.daysLeft,
              version: row.version,
              lastSeen: row.lastSeen,
            }))
        : null,
      phone: snap.value
        ? snap.value.phone.map((account) => ({
            customerId: account.customerId,
            balanceEur: account.balanceMils / 1000,
            state: account.state,
          }))
        : null,
      cases,
      chats,
      services: (await services()).map((one) => ({
        name: one.name,
        up: one.health.up,
        updatedAt: time(one.updatedAt),
      })),
    };
  }

  async function read(request: Request): Promise<Response> {
    if (request.method !== "GET") return json(405, { error: "Read only." });
    const given = KEY.exec(request.headers.get("authorization") ?? "")?.[1];
    const key = given
      ? await sql.first<Pick<Key, "id" | "name" | "expires_at" | "ended_at">>(
          `SELECT id, name, expires_at, ended_at FROM read_keys WHERE key_hash = ? AND ${BY_AN_OWNER}`,
          sha256(given),
        )
      : null;
    if (!key || key.ended_at !== null || key.expires_at <= now())
      return json(401, { error: "No such key, or it has run out." });
    // Counted in one statement, so two readings at once cannot both be the thirtieth.
    const hour = Math.floor(now() / HOUR_MS);
    const counted = await sql.run(
      "UPDATE read_keys SET used = CASE WHEN used_hour = ? THEN used + 1 ELSE 1 END, used_hour = ?, last_used_at = ? WHERE id = ? AND ended_at IS NULL AND (used_hour <> ? OR used < ?)",
      hour,
      hour,
      now(),
      key.id,
      hour,
      MAX_READINGS_PER_HOUR,
    );
    if (counted.changes === 0)
      return json(429, { error: "Too many readings in an hour." });
    const body = await status();
    await appendAudit(
      sql,
      {
        actor: `key:${key.name}`,
        action: "status.read",
        target: `key:${key.id}`,
        outcome: "ok",
      },
      now(),
    );
    return json(200, body);
  }

  /** Whether the schema step was run for the support assistant. */
  const tablesReady = () =>
    untilTable(
      sql
        .all("SELECT 1 FROM case_access, case_drafts LIMIT 1")
        .then(() => true),
      false,
    );

  async function page(
    context: Context,
    message: { made?: string; name?: string; error?: string } = {},
    code = 200,
  ): Promise<Response> {
    const { frame, lang: l } = context;
    const owner = context.session.account.role === "owner";
    const ready = await tablesReady();
    const keys = owner
      ? await sql.all<Key & { kind: Kind }>(
          `SELECT * FROM (SELECT 'numbers' AS kind, ${COLUMNS} FROM read_keys ${ready ? `UNION ALL SELECT 'cases', ${COLUMNS} FROM case_keys` : ""})
            ORDER BY ended_at IS NOT NULL, created_at DESC, id DESC LIMIT 100`,
        )
      : [];
    const on = await assistantMayAnswer(sql);
    const day = (at: number) => when(l, new Date(at).toISOString());
    const csrf = html`<input type="hidden" name="csrf" value="${frame.csrf ?? ""}">`;
    const state = (key: Key): Html =>
      key.ended_at !== null
        ? html`<span class="tag muted">${t(l, "Ended")}</span>`
        : key.expires_at <= now()
          ? html`<span class="tag warn">${t(l, "Run out")}</span>`
          : html`<span class="tag ok">${t(l, "Active")}</span>`;
    return respond(
      layout(
        frame,
        t(l, "Keys"),
        html`${message.error ? html`<p class="error" role="alert">${message.error}</p>` : ""}
${message.made ? html`<div class="info" role="status"><p>${t(l, "The key for {name}. It is shown only now: put it in the helper's own secret store, never in a chat, an email or GitHub.", { name: message.name ?? "" })}</p><p><code class="secret">${message.made}</code></p></div>` : ""}
<h2>${t(l, "Customer Support's assistant may read cases and write drafts")}</h2>
<p>${on ? html`<strong>${t(l, "On: with a key for support cases, the assistant reads them and writes drafts. A person sends each answer.")}</strong>` : html`${t(l, "Off: the assistant can read and write nothing.")}`}</p>
${
  !ready
    ? html`<p class="error">${t(l, NOT_READY)}</p>`
    : !on && !owner
      ? html`<p class="muted">${t(l, "Only an owner can switch it on.")}</p>`
      : html`<form method="post" action="/keys" class="inline">${csrf}<button name="action" value="${on ? "cases-off" : "cases-on"}"${on ? html` class="danger"` : ""}>${on ? t(l, "Switch it off now") : t(l, "Switch it on")}</button></form>`
}
${owner ? ownersPart() : ""}`,
      ),
      code,
    );

    function ownersPart(): Html {
      return html`<h2>${t(l, "Keys")}</h2>
<p><strong>${t(l, KIND_NAMES.numbers)}.</strong> ${t(l, "A key reads the board's numbers: open cases, trials, phone balances and which service is up. It says which customers are on trial or have a phone balance, by their customer id, which can hold a company's or a person's name. It cannot read what a customer wrote, and it cannot change anything. It runs out after 90 days, or when its owner's account is disabled.")}</p>
<p><strong>${t(l, KIND_NAMES.cases)}.</strong> ${t(l, "Only for the program that runs BlackArk's own Customer Support assistant, and only while the switch above is on. It lists the support cases without their text, and opens one case at a time to the assistant, for an hour: what the customer wrote, without their email address, and to write drafts and notes. It sends nothing to a customer and opens nothing else. It runs out after 90 days, or when its owner's account is disabled.")}</p>
<div class="scroll"><table>
<thead><tr><th>${t(l, "Name")}</th><th>${t(l, "Kind")}</th><th>${t(l, "Status")}</th><th>${t(l, "Added")}</th><th>${t(l, "Runs out")}</th><th>${t(l, "Last used")}</th><th></th></tr></thead>
<tbody>${keys.map(
        (key) =>
          html`<tr><td>${key.name}</td><td>${t(l, KIND_NAMES[key.kind])}</td><td>${state(key)}</td><td>${day(key.created_at)} <small class="muted">${key.created_by}</small></td><td>${day(key.expires_at)}</td><td>${key.last_used_at === null ? "–" : day(key.last_used_at)}</td><td>${key.ended_at === null ? html`<form method="post" action="/keys" class="inline">${csrf}<input type="hidden" name="kind" value="${key.kind}"><input type="hidden" name="id" value="${key.id}"><button name="action" value="end" class="ghost danger">${t(l, "End this key")}</button></form>` : ""}</td></tr>`,
      )}</tbody></table></div>
<h2>${t(l, "Make a key")}</h2>
<form method="post" action="/keys" class="stack">
  ${csrf}
  <label>${t(l, "Kind")}<select name="kind">${(Object.keys(KINDS) as Kind[]).map((kind) => html`<option value="${kind}">${t(l, KIND_NAMES[kind])}</option>`)}</select></label>
  <label>${t(l, "Who or what it is for")} <small class="muted">${t(l, "lower-case letters, digits, dot, dash")}</small><input name="name" required maxlength="40"></label>
  <button name="action" value="make" type="submit">${t(l, "Make a key")}</button>
</form>`;
    }
  }

  return {
    async handlePublic(request, url) {
      return url.pathname === "/operator/status" ? read(request) : null;
    },

    async handle(context) {
      if (context.url.pathname !== "/keys") return null;
      const { role } = context.session.account;
      const form = context.form ?? new URLSearchParams();
      const action = form.get("action");
      // To cut access off should not wait for an owner; to give it does. Nor is a key an administrator's.
      const may =
        role === "owner" ||
        (role === "admin" &&
          (context.request.method === "GET" || action === "cases-off"));
      if (!may) return context.refuse();
      if (context.request.method === "GET") {
        await context.audit("view", "keys");
        return page(context);
      }
      if (context.request.method !== "POST") return respond("", 405);
      const notReady = async () =>
        page(context, { error: t(context.lang, NOT_READY) }, 503);
      if (action === "cases-on" || action === "cases-off") {
        if (!(await tablesReady())) return notReady();
        const value = action === "cases-on" ? "on" : "off";
        await sql.batch([
          [
            "INSERT INTO board_settings (name, value, changed_at, changed_by) VALUES ('assistant-cases', ?, ?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value, changed_at = excluded.changed_at, changed_by = excluded.changed_by",
            value,
            now(),
            context.session.account.username,
          ],
          // Either way every case that was open to the assistant is not: on again starts afresh.
          ["DELETE FROM case_access"],
        ]);
        await context.audit(
          "setting.change",
          "setting:assistant-cases",
          "ok",
          value,
        );
        return redirect("/keys");
      }
      const kind = kindOf(form);
      if (!kind) return respond("", 400);
      const { prefix, table, target, counts } = KINDS[kind];
      if (kind === "cases" && !(await tablesReady())) return notReady();
      if (action === "make") {
        const name = (form.get("name") ?? "").trim().toLowerCase();
        if (!NAME.test(name))
          return page(
            context,
            { error: t(context.lang, "That name is not valid.") },
            400,
          );
        const key = prefix + newToken();
        const made = await sql.run(
          `INSERT INTO ${table} (name, key_hash, created_at, created_by, expires_at, ${counts}) VALUES (?, ?, ?, ?, ?, 0, 0)`,
          name,
          sha256(key),
          now(),
          context.session.account.username,
          now() + KEY_MS,
        );
        await context.audit(
          "key.make",
          `${target}:${made.lastRowId}`,
          "ok",
          name,
        );
        return page(context, { made: key, name });
      }
      if (action === "end") {
        const id = Number(form.get("id"));
        const ended = Number.isSafeInteger(id)
          ? await sql.run(
              `UPDATE ${table} SET ended_at = ? WHERE id = ? AND ended_at IS NULL`,
              now(),
              id,
            )
          : { changes: 0 };
        if (ended.changes > 0)
          await context.audit("key.end", `${target}:${id}`);
        return redirect("/keys");
      }
      return respond("", 400);
    },
  };
}
