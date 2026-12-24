/**
 * POST /checkin/export/ (export/index.php): the Control Board's read-only export, signed both ways
 * with `export_secret` (X-Ark-Time, X-Ark-Nonce, X-Ark-Signature over "<time>.<nonce>.<body>"), each
 * nonce taken once. Never an IP address, name, email, country, key, Stripe id or call id.
 */

import { concat, hashEquals, hmacHex, utf8 } from "../crypto";
import { answer, bodyRaw, type Ctx, JSON_HEADERS, NO_INDEX } from "../ctx";
import {
  intOf,
  now,
  PASSWORD_MAILS_KEPT_FOR_PAYING,
  PASSWORD_MAILS_PER_DAY,
  phoneState,
} from "../lib";
import { field, isoC, isoZ, jsonDecode, phpJson, type Row, str } from "../php";

const HEADERS = { ...JSON_HEADERS, ...NO_INDEX };
const refuse = (status: number, message: string) =>
  answer(status, phpJson({ error: message }), HEADERS);

/** Checks a request signed with `secret`; null when it holds, else the refusal. */
export async function signedRequest(
  request: Request,
  ctx: Ctx,
  secret: string,
  bytes: Uint8Array,
  refusal: (status: number, message: string) => Response,
): Promise<{ nonce: string } | Response> {
  const time = request.headers.get("x-ark-time") ?? "";
  const nonce = request.headers.get("x-ark-nonce") ?? "";
  const signature = request.headers.get("x-ark-signature") ?? "";
  if (
    !/^\d{1,12}$/.test(time) ||
    !/^[A-Za-z0-9_-]{16,64}$/.test(nonce) ||
    !hashEquals(
      await hmacHex(secret, concat(utf8(`${time}.${nonce}.`), bytes)),
      signature,
    )
  ) {
    return refusal(403, "Bad signature.");
  }
  if (Math.abs(ctx.time() - Number(time)) > 300)
    return refusal(403, "Stale request.");
  return { nonce };
}

/** Takes a nonce once (`table`: export_nonces, board_nonces, audit_copy_nonces); false when used. */
export async function takeNonce(
  ctx: Ctx,
  table: string,
  nonce: string,
): Promise<boolean> {
  await ctx.db.run(`DELETE FROM ${table} WHERE at < ?`, ctx.time() - 900);
  const take = await ctx.db.run(
    `INSERT OR IGNORE INTO ${table} (nonce, at) VALUES (?, ?)`,
    nonce,
    ctx.time(),
  );
  return take.changes > 0;
}

/** The answer, signed back for the request's nonce. */
export async function signedAnswer(
  ctx: Ctx,
  status: number,
  text: string,
  nonce: string,
  secret: string,
  headers: Record<string, string>,
): Promise<Response> {
  const at = String(ctx.time());
  return answer(status, text, {
    ...headers,
    "X-Ark-Time": at,
    "X-Ark-Signature": await hmacHex(secret, `${at}.${nonce}.${text}`),
  });
}

const n = (value: unknown) =>
  value === null || value === undefined ? null : intOf(value);
const s = (value: unknown) =>
  value === null || value === undefined ? null : str(value);
const list = (value: unknown) => (value ? str(value).split(",") : []);

export async function exportRoute(
  request: Request,
  ctx: Ctx,
): Promise<Response> {
  if (request.method !== "POST") return refuse(405, "POST only.");
  const secret = ctx.text("export_secret");
  if (secret.length < 32) return refuse(503, "Not configured.");
  const raw = await bodyRaw(request, 1024);
  if (raw === null) return refuse(413, "Too large.");
  const signed = await signedRequest(request, ctx, secret, raw.bytes, refuse);
  if (signed instanceof Response) return signed;
  if (field(jsonDecode(raw.text), "want") !== "export")
    return refuse(400, "Unknown request.");
  if (!(await takeNonce(ctx, "export_nonces", signed.nonce)))
    return refuse(409, "Already used.");
  const db = ctx.db;
  const installs = (
    await db.all<Row>(
      "SELECT customer_id, install_id, version, status, days_left, ends_at, employees, verified, first_seen, last_seen, checkins, people, active_people_7d, conversations_7d, phone_line, os, licence_key FROM installs ORDER BY customer_id, last_seen DESC LIMIT 5000",
    )
  ).map((row) => ({
    customerId: str(row.customer_id),
    installId: str(row.install_id),
    version: str(row.version),
    status: str(row.status),
    daysLeft: intOf(row.days_left),
    endsAt: s(row.ends_at),
    employees: n(row.employees),
    verified: intOf(row.verified) === 1,
    firstSeen: str(row.first_seen),
    lastSeen: str(row.last_seen),
    checkins: intOf(row.checkins),
    people: n(row.people),
    activePeople7d: n(row.active_people_7d),
    conversations7d: n(row.conversations_7d),
    phoneLine: row.phone_line === null ? null : intOf(row.phone_line) === 1,
    os: s(row.os),
    // 17 Dec 2026: 'old' or 'new', the key that signed the licence it last proved itself with.
    licenceKey: ["old", "new"].includes(str(row.licence_key ?? ""))
      ? row.licence_key
      : null,
  }));
  const licences = (
    await db.all<Row>(
      "SELECT customer_id, plan, seats, max_agents, addons, status, period_end, valid_until, updated_at FROM licenses ORDER BY customer_id, updated_at DESC LIMIT 5000",
    )
  ).map((row) => ({
    customerId: s(row.customer_id),
    plan: s(row.plan),
    seats: n(row.seats),
    maxAgents: n(row.max_agents),
    addons: list(row.addons),
    status: str(row.status),
    periodEnd: row.period_end ? isoZ(intOf(row.period_end)) : null,
    validUntil: s(row.valid_until),
    updatedAt: str(row.updated_at),
  }));
  const licencesSeen = (
    await db.all<Row>(
      "SELECT customer_id, kind, plan, seats, max_agents, addons, valid_until, first_seen, last_seen FROM licences_seen ORDER BY customer_id, kind LIMIT 5000",
    )
  ).map((row) => ({
    customerId: str(row.customer_id),
    kind: str(row.kind),
    plan: s(row.plan),
    seats: n(row.seats),
    maxAgents: n(row.max_agents),
    addons: list(row.addons),
    validUntil: s(row.valid_until),
    firstSeen: str(row.first_seen),
    lastSeen: str(row.last_seen),
  }));
  const numbers = (
    await db.all<Row>(
      "SELECT customer_id, status, number, ordered_at, paid_until FROM phone_numbers ORDER BY ordered_at DESC LIMIT 5000",
    )
  ).map((row) => ({
    customerId: str(row.customer_id),
    status: str(row.status),
    number: s(row.number),
    orderedAt: isoC(intOf(row.ordered_at)),
    paidUntil: row.paid_until ? isoC(intOf(row.paid_until)) : null,
  }));
  const servers = (
    await db.all<Row>(
      "SELECT customer_id, tier, status, ordered_at, paid_until FROM private_servers ORDER BY ordered_at DESC LIMIT 5000",
    )
  ).map((row) => ({
    customerId: str(row.customer_id),
    tier: str(row.tier),
    status: str(row.status),
    orderedAt: isoC(intOf(row.ordered_at)),
    paidUntil: row.paid_until ? isoC(intOf(row.paid_until)) : null,
  }));
  const phone = (
    await db.all<Row>(
      "SELECT customer_id, balance_mils, auto_topup, updated_at FROM phone_accounts ORDER BY customer_id LIMIT 5000",
    )
  ).map((row) => ({
    customerId: str(row.customer_id),
    balanceMils: intOf(row.balance_mils),
    state: phoneState(ctx, intOf(row.balance_mils)),
    autoTopup: intOf(row.auto_topup) === 1,
    updatedAt: str(row.updated_at),
  }));
  const ledger = (
    await db.all<Row>(
      "SELECT customer_id, kind, minutes, mils, written_off_mils, at FROM phone_ledger WHERE at >= ? ORDER BY id DESC LIMIT 5000",
      isoZ(ctx.time() - 90 * 86400),
    )
  ).map((row) => ({
    customerId: str(row.customer_id),
    kind: str(row.kind),
    minutes: intOf(row.minutes),
    mils: intOf(row.mils),
    writtenOffMils: intOf(row.written_off_mils),
    at: str(row.at),
  }));
  const day = ctx.time() - 86400;
  const passwordMails = (
    await db.all<Row>(
      "SELECT customer_id, COUNT(*) AS sent FROM password_mails WHERE at >= ? GROUP BY customer_id ORDER BY sent DESC, customer_id LIMIT 500",
      day,
    )
  ).map((row) => ({
    customerId: str(row.customer_id),
    sent: intOf(row.sent),
  }));
  const mailFailures = async (kind: string) =>
    intOf(
      await db.value(
        "SELECT COUNT(*) FROM mail_failures WHERE kind = ? AND at >= ?",
        kind,
        day,
      ),
    );
  const text = phpJson(
    {
      v: 1,
      generatedAt: now(ctx),
      installs,
      licences,
      licencesSeen,
      phone,
      numbers,
      servers,
      ledger,
      passwordMails: {
        sent: intOf(
          await db.value(
            "SELECT COUNT(*) FROM password_mails WHERE at >= ?",
            day,
          ),
        ),
        limit: PASSWORD_MAILS_PER_DAY,
        keptForPaying: PASSWORD_MAILS_KEPT_FOR_PAYING,
        customers: passwordMails,
      },
      mailFailures: {
        notSent: await mailFailures("not_sent"),
        unclear: await mailFailures("unclear"),
        address: await mailFailures("address"),
        limit: await mailFailures("limit"),
      },
      meterEventsWaiting: intOf(
        await db.value(
          "SELECT COUNT(*) FROM meter_events WHERE sent_at IS NULL",
        ),
      ),
      // Payment work that began over an hour ago and has not finished.
      unfinished: {
        stripeEvents: intOf(
          await db.value(
            "SELECT COUNT(*) FROM stripe_events_open WHERE at < ?",
            ctx.time() - 3600,
          ),
        ),
        topups: intOf(
          await db.value(
            "SELECT COUNT(*) FROM topup_open WHERE at < ?",
            ctx.time() - 3600,
          ),
        ),
      },
    },
    { slashes: true, unicode: true },
  );
  return signedAnswer(ctx, 200, text, signed.nonce, secret, HEADERS);
}
