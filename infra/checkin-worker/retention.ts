/**
 * Deleting what blackark.uk no longer needs (task #24; Security Engineer P-b): records are kept for
 * 1 week after a customer's service ends, phone records included, then deleted, as the privacy
 * notice says (docs/legal/privacy-notice.md, "How long we keep it"). The PHP does the same
 * (lib.php ark_retention_sweep), so the rule holds before the cut-over and the twin test checks both.
 *
 * Runs from the Cron Trigger every night, and at most once an hour after a stored check-in.
 *
 * 1. Limits and nonces: their hour, day or 15 minutes (they are also cleared as requests come).
 * 2. Pending trial codes after a day; self-serve trials 2 years after they end (the one-trial rule).
 * 3. A cancelled 24/7 support plan or private server order 1 week after it was cancelled.
 * 4. A customer's phone records (balance, ledger, meter events, numbers, the in-app add-on) 1 week
 *    after their phone line ends: the latest of the add-on's end, the end of every licence that
 *    carries phone, each number's cancellation, the last check-in of an install with a phone line,
 *    and the last movement on the balance. Never while prepaid money is left on the balance.
 * 5. A customer's check-ins, the licences seen at them, and their team and sub-profile records 1 week
 *    after the customer's service ends: the latest of every trial and licence end, every check-in,
 *    and anything still running (an active licence, sub-profile plan, support plan or server, or
 *    the phone line).
 * Licence rows stay: they are the payment record (kept as the law requires).
 */
import type { Ctx, Param } from "./ctx";
import { intOf } from "./lib";
import { str, strtotime } from "./php";

export const KEEP_AFTER_END = 7 * 86400;
const SWEEP_EVERY = 3600;

type Row = Record<string, unknown>;

/** An ISO date or Unix time as Unix seconds; `fallback` when it is neither. */
function when(value: unknown, fallback: number | null = null): number | null {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value === "number") return value;
  const text = String(value);
  if (/^\d+$/.test(text)) return Number(text);
  return strtotime(text) ?? fallback;
}

const latest = (values: Array<number | null>) =>
  values.reduce<number | null>(
    (max, v) => (v === null ? max : max === null ? v : Math.max(max, v)),
    null,
  );

export async function retentionSweep(
  ctx: Ctx,
  options: { onlyIfDue: boolean },
): Promise<void> {
  const db = ctx.db;
  const now = ctx.time();
  if (options.onlyIfDue) {
    const last = await db.value(
      "SELECT at FROM maintenance WHERE name = 'retention'",
    );
    if (last !== undefined && now - Number(last) < SWEEP_EVERY) return;
  }
  await db.run(
    "INSERT INTO maintenance (name, at) VALUES ('retention', ?) ON CONFLICT(name) DO UPDATE SET at = excluded.at",
    now,
  );
  const cutoff = now - KEEP_AFTER_END;
  const statements: Array<[string, ...Param[]]> = [
    ["DELETE FROM request_log WHERE at < ?", now - 3600],
    ["DELETE FROM renew_requests WHERE at < ?", now - 3600],
    ["DELETE FROM servers_requests WHERE at < ?", now - 3600],
    ["DELETE FROM priority_requests WHERE at < ?", now - 3600],
    ["DELETE FROM team_requests WHERE at < ?", now - 3600],
    ["DELETE FROM support_reply_reads WHERE at < ?", now - 3600],
    ["DELETE FROM support_requests WHERE at < ?", now - 86400],
    ["DELETE FROM support_unverified WHERE at < ?", now - 86400],
    ["DELETE FROM team_changes WHERE at < ?", now - 86400],
    ["DELETE FROM login_failures WHERE at < ?", now - 900],
    ["DELETE FROM export_nonces WHERE at < ?", now - 900],
    ["DELETE FROM board_nonces WHERE at < ?", now - 900],
    ["DELETE FROM audit_copy_nonces WHERE at < ?", now - 900],
    ["DELETE FROM admin_sessions WHERE at < ?", now - 1440],
    ["DELETE FROM selfserve_pending WHERE day_from < ?", now - 86400],
    ["DELETE FROM selfserve_trials WHERE until < ?", now - 730 * 86400],
    [
      "DELETE FROM support_plans WHERE status = 'cancelled' AND updated_at < ?",
      cutoff,
    ],
    [
      "DELETE FROM private_servers WHERE status = 'cancelled' AND updated_at < ?",
      cutoff,
    ],
  ];
  for (const [query, ...params] of statements) await db.run(query, ...params);

  const customers = await db.all<{ c: string }>(
    `SELECT customer_id AS c FROM installs UNION SELECT customer_id FROM licences_seen
     UNION SELECT customer_id FROM phone_accounts UNION SELECT customer_id FROM phone_ledger
     UNION SELECT customer_id FROM meter_events UNION SELECT customer_id FROM phone_numbers
     UNION SELECT customer_id FROM phone_addons UNION SELECT customer_id FROM subprofile_plans
     UNION SELECT customer_id FROM subprofile_free UNION SELECT customer_id FROM team_asked
     UNION SELECT customer_id FROM team_bindings UNION SELECT customer_id FROM team_digests`,
  );
  for (const { c } of customers) {
    const customer = str(c);
    const all = (query: string) => db.all<Row>(query, customer);
    const running = (status: unknown, ...on: string[]) =>
      on.includes(str(status));

    // The phone line's end (4).
    const phoneEnds: Array<number | null> = [];
    for (const row of await all(
      "SELECT status, updated_at FROM phone_addons WHERE customer_id = ?",
    )) {
      phoneEnds.push(
        running(row.status, "active", "past_due")
          ? now
          : when(row.updated_at, now),
      );
    }
    for (const row of await all(
      "SELECT status, valid_until, updated_at FROM licenses WHERE customer_id = ? AND (',' || addons || ',') LIKE '%,phone,%'",
    )) {
      phoneEnds.push(
        running(row.status, "active", "past_due")
          ? now
          : when(row.valid_until, when(row.updated_at, now)),
      );
    }
    for (const row of await all(
      "SELECT status, updated_at FROM phone_numbers WHERE customer_id = ?",
    )) {
      phoneEnds.push(
        row.status !== "cancelled" ? now : when(row.updated_at, now),
      );
    }
    for (const row of await all(
      "SELECT last_seen FROM installs WHERE customer_id = ? AND phone_line = 1",
    )) {
      phoneEnds.push(when(row.last_seen, now));
    }
    let balance = 0;
    for (const row of await all(
      "SELECT balance_mils, updated_at FROM phone_accounts WHERE customer_id = ?",
    )) {
      balance = intOf(row.balance_mils);
      phoneEnds.push(when(row.updated_at, now));
    }
    for (const row of await all(
      "SELECT MAX(at) AS at FROM phone_ledger WHERE customer_id = ?",
    ))
      phoneEnds.push(when(row.at));
    for (const row of await all(
      "SELECT MAX(at) AS at FROM meter_events WHERE customer_id = ?",
    ))
      phoneEnds.push(when(row.at));
    const phoneEnd = latest(phoneEnds);
    if (phoneEnd !== null && phoneEnd < cutoff && balance <= 0) {
      for (const table of [
        "phone_accounts",
        "phone_ledger",
        "meter_events",
        "phone_numbers",
        "phone_addons",
      ]) {
        await db.run(`DELETE FROM ${table} WHERE customer_id = ?`, customer);
      }
    }

    // The customer's service end (5).
    const ends: Array<number | null> = [
      phoneEnd !== null && balance > 0 ? now : phoneEnd,
    ];
    for (const row of await all(
      "SELECT ends_at, last_seen FROM installs WHERE customer_id = ?",
    )) {
      ends.push(when(row.ends_at), when(row.last_seen, now));
    }
    for (const row of await all(
      "SELECT status, valid_until, period_end, updated_at FROM licenses WHERE customer_id = ?",
    )) {
      ends.push(
        running(row.status, "active", "past_due")
          ? now
          : when(
              row.valid_until,
              when(row.period_end, when(row.updated_at, now)),
            ),
      );
    }
    for (const row of await all(
      "SELECT valid_until, last_seen FROM licences_seen WHERE customer_id = ?",
    )) {
      ends.push(when(row.valid_until), when(row.last_seen, now));
    }
    for (const row of await all(
      "SELECT until FROM selfserve_trials WHERE customer_id = ?",
    ))
      ends.push(when(row.until));
    for (const row of await all(
      "SELECT status, updated_at FROM subprofile_plans WHERE customer_id = ?",
    )) {
      ends.push(
        running(row.status, "active", "checkout")
          ? now
          : when(row.updated_at, now),
      );
    }
    for (const row of await all(
      "SELECT until FROM subprofile_free WHERE customer_id = ?",
    ))
      ends.push(when(row.until));
    for (const row of await all(
      "SELECT status, updated_at FROM support_plans WHERE customer_id = ?",
    )) {
      ends.push(row.status !== "cancelled" ? now : when(row.updated_at, now));
    }
    for (const row of await all(
      "SELECT status, updated_at FROM private_servers WHERE customer_id = ?",
    )) {
      ends.push(row.status !== "cancelled" ? now : when(row.updated_at, now));
    }
    for (const table of ["team_asked", "team_bindings", "team_digests"]) {
      for (const row of await all(
        `SELECT at FROM ${table} WHERE customer_id = ?`,
      ))
        ends.push(when(row.at, now));
    }
    const serviceEnd = latest(ends);
    if (serviceEnd !== null && serviceEnd < cutoff) {
      for (const table of [
        "installs",
        "licences_seen",
        "subprofile_plans",
        "subprofile_free",
        "team_asked",
        "team_bindings",
        "team_digests",
        "team_changes",
      ]) {
        await db.run(`DELETE FROM ${table} WHERE customer_id = ?`, customer);
      }
    }
  }
}
