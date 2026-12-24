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
 * 4. A customer's phone records (balance, calls, meter events, numbers, the in-app add-on) 1 week
 *    after their phone line ends: the latest of the add-on's end, the end of every licence that
 *    carries phone, each number's cancellation, the last check-in of an install with a phone line,
 *    and the last movement on the balance. Never while prepaid money is left on the balance.
 * 5. A customer's check-ins, the licences seen at them, and their team and sub-profile records 1 week
 *    after the customer's service ends: the latest of every trial and licence end, every check-in,
 *    and anything still running (an active licence, sub-profile plan, support plan or server, or
 *    the phone line).
 * Licence rows and the phone ledger's credits stay: they are the payment record (kept as the law
 * requires). What is deleted is checked again inside the delete itself.
 */
import type { Ctx, Param } from "./ctx";
import { intOf } from "./lib";
import { isoZ, str, strtotime } from "./php";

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

/** What each table says about when a customer's service or phone line ended. */
const READS = {
  installs: "SELECT customer_id, ends_at, last_seen, phone_line FROM installs",
  licenses:
    "SELECT customer_id, status, addons, valid_until, period_end, updated_at FROM licenses WHERE customer_id IS NOT NULL",
  licences_seen:
    "SELECT customer_id, valid_until, last_seen FROM licences_seen",
  selfserve_trials: "SELECT customer_id, until FROM selfserve_trials",
  phone_accounts:
    "SELECT customer_id, balance_mils, updated_at FROM phone_accounts",
  phone_ledger:
    "SELECT customer_id, MAX(at) AS at FROM phone_ledger WHERE mils <= 0 GROUP BY customer_id",
  meter_events:
    "SELECT customer_id, MAX(at) AS at FROM meter_events GROUP BY customer_id",
  phone_numbers: "SELECT customer_id, status, updated_at FROM phone_numbers",
  phone_addons: "SELECT customer_id, status, updated_at FROM phone_addons",
  subprofile_plans:
    "SELECT customer_id, status, paid, subscription_id, updated_at FROM subprofile_plans",
  subprofile_free: "SELECT customer_id, until FROM subprofile_free",
  support_plans: "SELECT customer_id, status, updated_at FROM support_plans",
  private_servers:
    "SELECT customer_id, status, updated_at FROM private_servers",
  // An ended one reads as a cancelled plan does: the service went on until then.
  training_orders:
    "SELECT customer_id, CASE status WHEN 'ended' THEN 'cancelled' ELSE status END AS status, updated_at FROM training_orders",
  team_asked: "SELECT customer_id, at FROM team_asked",
  team_bindings: "SELECT customer_id, at FROM team_bindings",
  team_digests: "SELECT customer_id, at FROM team_digests",
};

/** The tables that hold something to delete once a customer's service has ended. */
const OWNERS: Array<keyof typeof READS> = [
  "installs",
  "licences_seen",
  "phone_accounts",
  "phone_ledger",
  "meter_events",
  "phone_numbers",
  "phone_addons",
  "subprofile_plans",
  "subprofile_free",
  "team_asked",
  "team_bindings",
  "team_digests",
];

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
    ["DELETE FROM password_mails WHERE at < ?", now - 86400],
    ["DELETE FROM mail_failures WHERE at < ?", now - 86400],
    ["DELETE FROM mail_sends WHERE at < ?", now - 86400],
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
    [
      "DELETE FROM training_orders WHERE status = 'ended' AND updated_at < ?",
      cutoff,
    ],
  ];
  await db.batch(statements);

  // Everything the ends are read from, in one read, then worked out here: D1 counts a batch as one
  // query, and one query per customer and table would soon pass its limit for a run.
  const tables = Object.keys(READS) as Array<keyof typeof READS>;
  const read = await db.readAll(tables.map((table) => [READS[table]]));
  const byCustomer = new Map<string, Partial<Record<string, Row[]>>>();
  tables.forEach((table, index) => {
    for (const row of read[index] ?? []) {
      const customer = str(row.customer_id);
      const kept = byCustomer.get(customer) ?? {};
      const rows = kept[table] ?? [];
      rows.push(row);
      kept[table] = rows;
      byCustomer.set(customer, kept);
    }
  });

  const deletes: Array<[string, ...Param[]]> = [];
  const since = isoZ(cutoff);
  /** Deletes the customer's rows in `names`, unless `still` finds that the service goes on. */
  const forget = (
    customer: string,
    names: Array<[string, string?]>,
    still: string,
    ...params: Param[]
  ) => {
    for (const [name, only = ""] of names)
      deletes.push([
        `DELETE FROM ${name} WHERE customer_id = ?${only} AND NOT EXISTS (${still})`,
        customer,
        customer,
        ...params,
      ]);
  };
  const running = (status: unknown, ...on: string[]) =>
    on.includes(str(status));
  for (const [customer, kept] of byCustomer) {
    // Licence rows, support plans and servers alone keep nothing else to delete.
    if (!OWNERS.some((table) => kept[table])) continue;
    const rows = (table: keyof typeof READS): Row[] => kept[table] ?? [];

    // The phone line's end (4).
    const phoneEnds: Array<number | null> = [];
    for (const row of rows("phone_addons"))
      phoneEnds.push(
        running(row.status, "active", "past_due")
          ? now
          : when(row.updated_at, now),
      );
    for (const row of rows("licenses"))
      if (
        str(row.addons ?? "")
          .split(",")
          .includes("phone")
      )
        phoneEnds.push(
          running(row.status, "active", "past_due")
            ? now
            : when(row.valid_until, when(row.updated_at, now)),
        );
    for (const row of rows("phone_numbers"))
      phoneEnds.push(
        row.status !== "cancelled" ? now : when(row.updated_at, now),
      );
    for (const row of rows("installs"))
      if (intOf(row.phone_line ?? 0) === 1)
        phoneEnds.push(when(row.last_seen, now));
    let balance = 0;
    for (const row of rows("phone_accounts")) {
      balance = intOf(row.balance_mils);
      phoneEnds.push(when(row.updated_at, now));
    }
    for (const row of [...rows("phone_ledger"), ...rows("meter_events")])
      phoneEnds.push(when(row.at));
    const phoneEnd = latest(phoneEnds);
    if (phoneEnd !== null && phoneEnd < cutoff && balance <= 0)
      // The balance last: the others look at it.
      forget(
        customer,
        [
          ["phone_ledger", " AND mils <= 0"],
          ["meter_events"],
          ["phone_numbers"],
          ["phone_addons"],
          ["phone_accounts"],
        ],
        "SELECT 1 FROM phone_accounts WHERE customer_id = ? AND (balance_mils > 0 OR updated_at >= ?)",
        since,
      );

    // The customer's service end (5).
    const ends: Array<number | null> = [
      phoneEnd !== null && balance > 0 ? now : phoneEnd,
    ];
    for (const row of rows("installs"))
      ends.push(when(row.ends_at), when(row.last_seen, now));
    for (const row of rows("licenses"))
      ends.push(
        running(row.status, "active", "past_due")
          ? now
          : when(
              row.valid_until,
              when(row.period_end, when(row.updated_at, now)),
            ),
      );
    for (const row of rows("licences_seen"))
      ends.push(when(row.valid_until), when(row.last_seen, now));
    for (const row of rows("selfserve_trials")) ends.push(when(row.until));
    // Ended only once Stripe says so, or when nothing was ever bought.
    for (const row of rows("subprofile_plans"))
      ends.push(
        running(row.status, "canceled", "cancelled", "incomplete_expired") ||
          (row.subscription_id === null && intOf(row.paid) === 0)
          ? when(row.updated_at, now)
          : now,
      );
    for (const row of rows("subprofile_free")) ends.push(when(row.until));
    for (const row of [
      ...rows("support_plans"),
      ...rows("private_servers"),
      ...rows("training_orders"),
    ])
      ends.push(row.status !== "cancelled" ? now : when(row.updated_at, now));
    for (const row of [
      ...rows("team_asked"),
      ...rows("team_bindings"),
      ...rows("team_digests"),
    ])
      ends.push(when(row.at, now));
    const end = latest(ends);
    if (end !== null && end < cutoff)
      forget(
        customer,
        [
          ["licences_seen"],
          ["subprofile_plans"],
          ["subprofile_free"],
          ["team_asked"],
          ["team_bindings"],
          ["team_digests"],
          ["team_changes"],
          ["installs"],
        ],
        "SELECT 1 FROM installs WHERE customer_id = ? AND last_seen >= ? UNION ALL SELECT 1 FROM licenses WHERE customer_id = ? AND status IN ('active', 'past_due')",
        since,
        customer,
      );
  }
  if (deletes.length > 0) await db.batch(deletes);
}
