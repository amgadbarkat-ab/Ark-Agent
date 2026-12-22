/**
 * Read-only keys, for a helper that cannot use a passkey (Amgad, 21 Dec 2026: the COO's daily report).
 *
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
import type { Sql } from "./sql";
import {
  checkinDataStale,
  checkinDataUpdatedAt,
  customerRows,
  overview,
} from "./summary";

export const KEY_MS = 90 * 86_400_000;
export const MAX_READINGS_PER_HOUR = 30;
const HOUR_MS = 3_600_000;
const NAME = /^[a-z0-9][a-z0-9 ._-]{1,39}$/;
/** So a key found in a file or a log says what it is. */
const PREFIX = "arkboard_ro_";
const KEY = /^Bearer (arkboard_ro_[A-Za-z0-9_-]{43})$/;

type Key = {
  id: number;
  name: string;
  created_at: number;
  created_by: string;
  expires_at: number;
  ended_at: number | null;
  last_used_at: number | null;
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });

export function readOnlyKeys(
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
      ? await sql.first<Key>(
          // Its owner must still be one, whatever way the account was changed.
          "SELECT id, name, created_at, created_by, expires_at, ended_at, last_used_at FROM read_keys WHERE key_hash = ? AND created_by IN (SELECT username FROM accounts WHERE status = 'active' AND role = 'owner')",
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

  async function page(
    context: Context,
    message: { made?: string; name?: string; error?: string } = {},
    code = 200,
  ): Promise<Response> {
    const { frame, lang: l } = context;
    const keys = await sql.all<Key>(
      "SELECT id, name, created_at, created_by, expires_at, ended_at, last_used_at FROM read_keys ORDER BY ended_at IS NOT NULL, id DESC LIMIT 50",
    );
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
        t(l, "Read-only keys"),
        html`${message.error ? html`<p class="error" role="alert">${message.error}</p>` : ""}
${message.made ? html`<div class="info" role="status"><p>${t(l, "The key for {name}. It is shown only now: put it in the helper's own secret store, never in a chat, an email or GitHub.", { name: message.name ?? "" })}</p><p><code class="secret">${message.made}</code></p></div>` : ""}
<p>${t(l, "A key reads the board's numbers: open cases, trials, phone balances and which service is up. It says which customers are on trial or have a phone balance, by their customer id, which can hold a company's or a person's name. It cannot read what a customer wrote, and it cannot change anything. It runs out after 90 days, or when its owner's account is disabled.")}</p>
<div class="scroll"><table>
<thead><tr><th>${t(l, "Name")}</th><th>${t(l, "Status")}</th><th>${t(l, "Added")}</th><th>${t(l, "Runs out")}</th><th>${t(l, "Last used")}</th><th></th></tr></thead>
<tbody>${keys.map(
          (key) =>
            html`<tr><td>${key.name}</td><td>${state(key)}</td><td>${day(key.created_at)} <small class="muted">${key.created_by}</small></td><td>${day(key.expires_at)}</td><td>${key.last_used_at === null ? "–" : day(key.last_used_at)}</td><td>${key.ended_at === null ? html`<form method="post" action="/keys" class="inline">${csrf}<input type="hidden" name="id" value="${key.id}"><button name="action" value="end" class="ghost danger">${t(l, "End this key")}</button></form>` : ""}</td></tr>`,
        )}</tbody></table></div>
<h2>${t(l, "Make a key")}</h2>
<form method="post" action="/keys" class="stack">
  ${csrf}
  <label>${t(l, "Who or what it is for")} <small class="muted">${t(l, "lower-case letters, digits, dot, dash")}</small><input name="name" required maxlength="40"></label>
  <button name="action" value="make" type="submit">${t(l, "Make a key")}</button>
</form>`,
      ),
      code,
    );
  }

  return {
    async handlePublic(request, url) {
      return url.pathname === "/operator/status" ? read(request) : null;
    },

    async handle(context) {
      if (context.url.pathname !== "/keys") return null;
      if (context.session.account.role !== "owner") return context.refuse();
      if (context.request.method === "GET") {
        await context.audit("view", "keys");
        return page(context);
      }
      if (context.request.method !== "POST") return respond("", 405);
      const form = context.form ?? new URLSearchParams();
      if (form.get("action") === "make") {
        const name = (form.get("name") ?? "").trim().toLowerCase();
        if (!NAME.test(name))
          return page(
            context,
            { error: t(context.lang, "That name is not valid.") },
            400,
          );
        const key = PREFIX + newToken();
        const made = await sql.run(
          "INSERT INTO read_keys (name, key_hash, created_at, created_by, expires_at, used_hour, used) VALUES (?, ?, ?, ?, ?, 0, 0)",
          name,
          sha256(key),
          now(),
          context.session.account.username,
          now() + KEY_MS,
        );
        await context.audit("key.make", `key:${made.lastRowId}`, "ok", name);
        return page(context, { made: key, name });
      }
      if (form.get("action") === "end") {
        const id = Number(form.get("id"));
        const ended = Number.isSafeInteger(id)
          ? await sql.run(
              "UPDATE read_keys SET ended_at = ? WHERE id = ? AND ended_at IS NULL",
              now(),
              id,
            )
          : { changes: 0 };
        if (ended.changes > 0) await context.audit("key.end", `key:${id}`);
        return redirect("/keys");
      }
      return respond("", 400);
    },
  };
}
