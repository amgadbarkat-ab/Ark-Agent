/**
 * "Train your agents" (Amgad, 19 Dec 2026): a customer pays BlackArk's development team by the month to
 * train its digital employees. Design: .scratch/train-agents/spec.md.
 *
 * - `POST /intake/order` with kind "training" (orders.ts): blackark.uk says how a subscription stands.
 *   The first message opens the order and a case, so somebody hears of it.
 * - `POST /intake/training`: the package the customer read and paid for, signed by blackark.uk, which
 *   takes one only for a paid order. The text goes to a private bucket; the goal and the employees'
 *   names are kept beside the order, to work from.
 * - The Training page: every order, its payment, its stage. Owner and admin download the package, set
 *   the stage and delete the package. Payments are cancelled and refunded on the customer's page.
 * - A week after the subscription ends, the package and what came out of it are deleted. So are they when
 *   nothing was paid for so long that the message of its end must have been lost.
 *
 * What is in a package is the customer's: shown as text, never in the audit log.
 */
import { createHash } from "node:crypto";
import { appendAudit } from "./audit";
import {
  type Context,
  CUSTOMER_ID,
  type Extension,
  redirect,
  respond,
} from "./board";
import { openCase } from "./cases";
import { type Html, html } from "./html";
import { type Lang, t, when } from "./i18n";
import { json, readSigned } from "./intake";
import * as pages from "./pages";
import { can } from "./roles";
import type { Sql } from "./sql";
import type { R2Bucket } from "./workers";

const KEEP_ENDED_MS = 7 * 86_400_000;
/** Stripe gives up on a failed payment long before this: past it, the subscription is over. */
const LOST_END_MS = 60 * 86_400_000;
/** As much as blackark.uk passes on. */
const MAX_PACKAGE_BODY = 4_300_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SUBSCRIPTION = /^sub_[A-Za-z0-9_]{1,80}$/;

const PAYMENTS = ["active", "past_due", "ending", "ended"] as const;
type Payment = (typeof PAYMENTS)[number];
/** Set by hand. An order starts at "ordered" and moves to "received" when its package comes. */
const STAGES = ["ordered", "received", "training", "delivered"] as const;
type Stage = (typeof STAGES)[number];

const PAYMENT_WORDS: Record<Payment, string> = {
  active: "paid",
  past_due: "payment failed",
  ending: "cancelled, runs to the end of the paid month",
  ended: "ended",
};
const STAGE_WORDS: Record<Stage, string> = {
  ordered: "Waiting for the package",
  received: "Package received",
  training: "In training",
  delivered: "Delivered",
};

export type TrainingOrder = {
  subscription_id: string;
  customer_id: string;
  request_id: string;
  agents: number;
  payment: Payment;
  stage: Stage;
  ordered_at: string;
  paid_until: string | null;
  ended_at: string | null;
  /** The four below come out of the package and are emptied with it. */
  goal: string | null;
  context: string | null;
  months: number | null;
  agent_names: string | null;
  package_key: string | null;
  package_bytes: number | null;
  received_at: string | null;
  /** Which wording the customer agreed to, and when, as their app says. */
  agreed_version: string | null;
  agreed_at: string | null;
  deleted_at: string | null;
  case_number: number | null;
  updated_at: string;
};

const getOrder = (sql: Sql, subscription: string) =>
  sql.first<TrainingOrder>(
    "SELECT * FROM training_orders WHERE subscription_id = ?",
    subscription,
  );

type Told = {
  subscriptionId: string;
  customerId: string;
  requestId: string;
  agents: number;
  payment: Payment;
  orderedAt: string;
  paidUntil: string | null;
};

const date = (value: unknown): string | null =>
  typeof value === "string" &&
  value.length <= 40 &&
  Number.isFinite(Date.parse(value))
    ? value
    : null;

function readTold(value: unknown): Told | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  const { subscriptionId, customerId, requestId, agents, status } = body;
  const orderedAt = date(body.orderedAt);
  const paidUntil = body.paidUntil === null ? null : date(body.paidUntil);
  if (
    body.kind !== "training" ||
    typeof subscriptionId !== "string" ||
    !SUBSCRIPTION.test(subscriptionId) ||
    typeof customerId !== "string" ||
    !CUSTOMER_ID.test(customerId) ||
    typeof requestId !== "string" ||
    !UUID.test(requestId) ||
    typeof agents !== "number" ||
    !Number.isInteger(agents) ||
    agents < 1 ||
    agents > 20 ||
    !PAYMENTS.includes(status as Payment) ||
    !orderedAt ||
    (body.paidUntil !== null && !paidUntil)
  )
    return null;
  return {
    subscriptionId,
    customerId,
    requestId,
    agents,
    payment: status as Payment,
    orderedAt,
    paidUntil,
  };
}

/** The order as blackark.uk tells it: opened once, with its case, then kept up to date. */
async function saveOrder(
  sql: Sql,
  told: Told,
  now: number,
): Promise<TrainingOrder | "another customer's"> {
  const at = new Date(now).toISOString();
  const known = await getOrder(sql, told.subscriptionId);
  if (known && known.customer_id !== told.customerId)
    return "another customer's";
  if (!known) {
    const made = await openCase(
      sql,
      {
        customerId: told.customerId,
        channel: "in-app",
        language: "el",
        priority: "normal",
        plan: "paid",
        subject: `Train your agents: ${told.agents} digital employee${told.agents === 1 ? "" : "s"}`,
        note: `Training was ordered and paid in the app. The order, the goal and the package are on the Training page: /training/${told.subscriptionId}`,
        sourceRef: `order:${told.subscriptionId}`,
      },
      "intake:order",
      now,
    );
    await sql.run(
      "INSERT OR IGNORE INTO training_orders (subscription_id, customer_id, request_id, agents, payment, stage, ordered_at, paid_until, case_number, updated_at) VALUES (?, ?, ?, ?, ?, 'ordered', ?, ?, ?, ?)",
      told.subscriptionId,
      told.customerId,
      told.requestId,
      told.agents,
      told.payment,
      told.orderedAt,
      told.paidUntil,
      made.number,
      at,
    );
    await appendAudit(
      sql,
      {
        actor: "intake:order",
        action: "training.create",
        target: `training:${told.subscriptionId}`,
        outcome: "ok",
        detail: `customer ${told.customerId}, ${told.agents} employees, case #${made.number}`,
      },
      now,
    );
  } else if (known.payment !== told.payment)
    await appendAudit(
      sql,
      {
        actor: "intake:order",
        action: "training.payment",
        target: `training:${told.subscriptionId}`,
        outcome: "ok",
        detail: `${known.payment} to ${told.payment}`,
      },
      now,
    );
  // An ended subscription never comes back at Stripe, so late news does not bring it back here.
  await sql.run(
    `UPDATE training_orders SET payment = ?, paid_until = COALESCE(?, paid_until),
       ended_at = CASE WHEN ? = 'ended' THEN ? ELSE NULL END, updated_at = ?
     WHERE subscription_id = ? AND payment <> 'ended'`,
    told.payment,
    told.paidUntil,
    told.payment,
    at,
    at,
    told.subscriptionId,
  );
  return (await getOrder(sql, told.subscriptionId)) as TrainingOrder;
}

/** `POST /intake/order`, kind "training". */
export async function trainingOrder(
  sql: Sql,
  value: unknown,
  now: number,
): Promise<Response> {
  const told = readTold(value);
  if (!told) return json(400, { error: "Not a training order." });
  const saved = await saveOrder(sql, told, now);
  return typeof saved === "string"
    ? json(409, { error: "Another customer's order." })
    : json(200, { ok: true });
}

const short = (value: unknown, max: number) =>
  typeof value === "string" ? value.slice(0, max) : "";

/** `POST /intake/training`: one package, for the bucket. The same one twice changes nothing. */
async function takePackage(
  sql: Sql,
  bucket: R2Bucket | null,
  value: unknown,
  now: number,
): Promise<Response> {
  const told = readTold(value);
  const {
    package: body,
    sha256,
    agreedVersion,
    agreedAt,
  } = (value ?? {}) as Record<string, unknown>;
  if (
    !told ||
    typeof body !== "string" ||
    createHash("sha256").update(body).digest("hex") !== sha256
  )
    return json(400, { error: "Not a training package." });
  let inside: Record<string, unknown>;
  try {
    inside = JSON.parse(body) as Record<string, unknown>;
  } catch {
    return json(400, { error: "Not a training package." });
  }
  if (
    inside?.format !== 1 ||
    !Array.isArray(inside.agents) ||
    inside.agents.length !== told.agents
  )
    return json(400, { error: "Not a training package." });
  if (!bucket) return json(503, { error: "No place to keep it yet." });
  const order = await saveOrder(sql, told, now);
  if (typeof order === "string")
    return json(409, { error: "Another customer's order." });
  if (order.payment === "ended")
    return json(409, { error: "This training has ended." });
  // One package an order: what the customer read and paid for does not change afterwards.
  if (order.received_at) return json(200, { ok: true, repeated: true });
  const key = `training/${order.subscription_id}/${sha256}.json`;
  await bucket.put(key, body, {
    httpMetadata: { contentType: "application/json" },
  });
  const at = new Date(now).toISOString();
  await sql.run(
    `UPDATE training_orders SET stage = CASE stage WHEN 'ordered' THEN 'received' ELSE stage END, goal = ?, context = ?, months = ?,
       agent_names = ?, package_key = ?, package_bytes = ?, received_at = ?, agreed_version = ?, agreed_at = ?, updated_at = ?
     WHERE subscription_id = ? AND received_at IS NULL`,
    short(inside.goal, 4000),
    short(inside.context, 16_000),
    typeof inside.months === "number" ? Math.trunc(inside.months) : null,
    JSON.stringify(
      inside.agents
        .slice(0, 20)
        .map((agent) => short((agent as { name?: unknown } | null)?.name, 200)),
    ),
    key,
    Buffer.byteLength(body),
    at,
    short(agreedVersion, 40) || null,
    date(agreedAt),
    at,
    order.subscription_id,
  );
  await appendAudit(
    sql,
    {
      actor: "intake:training",
      action: "training.receive",
      target: `training:${order.subscription_id}`,
      outcome: "ok",
      detail: `${Buffer.byteLength(body)} bytes, sha256 ${sha256}`,
    },
    now,
  );
  return json(200, { ok: true });
}

/** Deletes a package and everything that came out of it. The order itself stays, as a payment record. */
async function forgetPackage(
  sql: Sql,
  bucket: R2Bucket | null,
  order: TrainingOrder,
  by: string,
  now: number,
): Promise<boolean> {
  // Everything under the order's name, recorded as received or not, so a file nothing points to goes too.
  if (order.received_at && !bucket) return false;
  if (bucket) {
    const { objects } = await bucket.list({
      prefix: `training/${order.subscription_id}/`,
    });
    for (const { key } of objects) await bucket.delete(key);
  }
  const at = new Date(now).toISOString();
  await sql.run(
    "UPDATE training_orders SET goal = NULL, context = NULL, months = NULL, agent_names = NULL, package_key = NULL, package_bytes = NULL, deleted_at = ?, updated_at = ? WHERE subscription_id = ?",
    at,
    at,
    order.subscription_id,
  );
  await appendAudit(
    sql,
    {
      actor: by,
      action: "training.delete",
      target: `training:${order.subscription_id}`,
      outcome: "ok",
      detail: "package, goal and context",
    },
    now,
  );
  return true;
}

/** Every night: packages whose subscription ended a week ago. */
export async function sweepTraining(
  sql: Sql,
  bucket: R2Bucket | null,
  now: number,
): Promise<void> {
  const due = await sql.all<TrainingOrder>(
    `SELECT * FROM training_orders WHERE deleted_at IS NULL
       AND ((payment = 'ended' AND ended_at < ?) OR COALESCE(paid_until, ordered_at) < ?) LIMIT 50`,
    new Date(now - KEEP_ENDED_MS).toISOString(),
    new Date(now - LOST_END_MS).toISOString(),
  );
  for (const order of due) {
    try {
      if (await forgetPackage(sql, bucket, order, "nightly", now)) continue;
    } catch {
      // Said below, and tried again the next night; the rest go on.
    }
    await appendAudit(
      sql,
      {
        actor: "nightly",
        action: "training.delete",
        target: `training:${order.subscription_id}`,
        outcome: "refused",
        detail: "the package store could not be reached",
      },
      now,
    );
  }
}

// ---- Pages -------------------------------------------------------------------------------------

function paymentTag(l: Lang, payment: Payment): Html {
  const tone =
    payment === "active" ? "ok" : payment === "past_due" ? "bad" : "muted";
  return html`<span class="tag ${tone}">${t(l, PAYMENT_WORDS[payment])}</span>`;
}

function listPage(frame: pages.Frame, rows: TrainingOrder[]): string {
  const l = frame.lang;
  return pages.layout(
    frame,
    t(l, "Training"),
    html`<p>${t(l, '"Train your agents": digital employees that customers pay BlackArk to train, by the month.')}</p>
<div class="scroll"><table>
<thead><tr><th>${t(l, "Customer")}</th><th>${t(l, "Digital employees")}</th><th>${t(l, "Stage")}</th><th>${t(l, "Payment")}</th><th>${t(l, "Ordered")}</th><th>${t(l, "Paid until")}</th><th></th></tr></thead>
<tbody>${
      rows.length === 0
        ? html`<tr><td colspan="7">${t(l, "No training orders.")}</td></tr>`
        : rows.map(
            (row) =>
              html`<tr><td><a href="/customers/${encodeURIComponent(row.customer_id)}">${row.customer_id}</a></td><td>${row.agents}</td><td>${t(l, STAGE_WORDS[row.stage])}</td><td>${paymentTag(l, row.payment)}</td><td>${when(l, row.ordered_at)}</td><td>${row.paid_until ? when(l, row.paid_until) : "–"}</td><td><a href="/training/${row.subscription_id}">${t(l, "Open")}</a></td></tr>`,
          )
    }</tbody></table></div>`,
  );
}

/** The customer's target: so many months after the order. A target, not an end. */
function target(row: TrainingOrder): string | null {
  if (!row.months) return null;
  const day = new Date(row.ordered_at);
  day.setUTCMonth(day.getUTCMonth() + row.months);
  return day.toISOString();
}

const lines = (text: string) =>
  text
    .split("\n")
    .map((line, index) => html`${index ? html`<br>` : ""}${line}`);

function orderPage(
  frame: pages.Frame,
  row: TrainingOrder,
  mayManage: boolean,
  error?: string,
): string {
  const l = frame.lang;
  const by = target(row);
  const names = row.agent_names
    ? (JSON.parse(row.agent_names) as string[])
    : [];
  const hidden = (action: string) =>
    html`<input type="hidden" name="csrf" value="${frame.csrf ?? ""}"><input type="hidden" name="action" value="${action}">`;
  const here = `/training/${row.subscription_id}`;
  return pages.layout(
    frame,
    `${t(l, "Training")}: ${row.customer_id}`,
    html`${error ? html`<p class="error" role="alert">${error}</p>` : ""}
<dl class="facts">
<dt>${t(l, "Customer")}</dt><dd><a href="/customers/${encodeURIComponent(row.customer_id)}">${row.customer_id}</a></dd>
<dt>${t(l, "Digital employees")}</dt><dd>${row.agents}${names.length ? html`: ${names.join(", ")}` : ""}</dd>
<dt>${t(l, "Stage")}</dt><dd>${t(l, STAGE_WORDS[row.stage])}</dd>
<dt>${t(l, "Payment")}</dt><dd>${paymentTag(l, row.payment)} <code>${row.subscription_id}</code></dd>
<dt>${t(l, "Ordered")}</dt><dd>${when(l, row.ordered_at)}</dd>
<dt>${t(l, "Paid until")}</dt><dd>${row.paid_until ? when(l, row.paid_until) : "–"}</dd>
<dt>${t(l, "Target date")}</dt><dd>${by ? when(l, by) : "–"}</dd>
<dt>${t(l, "Agreed to")}</dt><dd>${row.agreed_at ? html`${when(l, row.agreed_at)} (${t(l, "wording")} ${row.agreed_version ?? "?"})` : "–"}</dd>
<dt>${t(l, "Case")}</dt><dd>${row.case_number ? html`<a href="/cases/${row.case_number}">#${row.case_number}</a>` : "–"}</dd>
</dl>
${
  row.goal === null
    ? html`<p class="muted">${t(l, row.deleted_at ? "The package was deleted." : "The customer's computer sends the package within an hour of the payment, when ArkAgent is open.")}</p>`
    : html`<h2>${t(l, "Goal")}</h2><p>${lines(row.goal)}</p>
<h2>${t(l, "Business context")}</h2><p>${row.context ? lines(row.context) : "–"}</p>`
}
${
  !mayManage
    ? html`<p class="muted">${t(l, "Only an owner or admin can download the package or change the order.")}</p>`
    : html`<h2>${t(l, "Manage")}</h2>
${row.package_key ? html`<p><a href="${here}/package">${t(l, "Download the package")}</a> (${Math.ceil((row.package_bytes ?? 0) / 1024)} KB). ${t(l, "Each download is in the audit log. Names can remain in it. Delete your copy when the training ends, and never give it to an agent that can reach our systems.")}</p>` : ""}
<form method="post" action="${here}" class="stack">
  ${hidden("stage")}
  <label>${t(l, "Stage")}<select name="stage">${STAGES.map((stage) => html`<option value="${stage}"${stage === row.stage ? html` selected` : ""}>${t(l, STAGE_WORDS[stage])}</option>`)}</select></label>
  <button type="submit">${t(l, "Save")}</button>
</form>
<p><a href="/customers/${encodeURIComponent(row.customer_id)}/manage">${t(l, "Cancel or refund the subscription")}</a></p>
${
  row.goal === null
    ? ""
    : html`<form method="post" action="${here}" class="stack">
  ${hidden("delete")}
  <label><input type="checkbox" name="sure" value="yes" required> ${t(l, "Delete the package, the goal and the context for good")}</label>
  <button type="submit">${t(l, "Delete")}</button>
</form>`
}`
}`,
  );
}

// ---- The extension -----------------------------------------------------------------------------

export function trainingExtension(
  sql: Sql,
  options: {
    /** INTAKE_SECRET: blackark.uk's signature. */
    secret?: string | null;
    bucket?: R2Bucket | null;
    now?: () => number;
  } = {},
): Extension {
  const now = options.now ?? Date.now;
  const bucket = options.bucket ?? null;
  return {
    async handlePublic(request, url) {
      if (url.pathname !== "/intake/training" || !options.secret) return null;
      const signed = await readSigned(
        sql,
        request,
        options.secret,
        now(),
        MAX_PACKAGE_BODY,
      );
      return signed instanceof Response
        ? signed
        : takePackage(sql, bucket, signed.json, now());
    },

    async customerSection(customerId, lang) {
      const rows = await sql.all<TrainingOrder>(
        "SELECT * FROM training_orders WHERE customer_id = ? ORDER BY ordered_at DESC LIMIT 20",
        customerId,
      );
      if (rows.length === 0) return null;
      return html`<h2>${t(lang, "Training")}</h2><ul>${rows.map(
        (row) =>
          html`<li><a href="/training/${row.subscription_id}">${when(lang, row.ordered_at)}</a> · ${t(lang, "Digital employees")}: ${row.agents} · ${t(lang, STAGE_WORDS[row.stage])} · ${t(lang, PAYMENT_WORDS[row.payment])}</li>`,
      )}</ul>`;
    },

    async handle(context: Context) {
      const { url, frame, session, lang } = context;
      const path = url.pathname;
      if (path !== "/training" && !path.startsWith("/training/")) return null;
      const role = session.account.role;
      if (!can(role, "cases.read")) return context.refuse();
      const mayManage = can(role, "manage");
      const method = context.request.method;
      if (path === "/training" && method === "GET") {
        await context.audit("view", "training");
        return respond(
          listPage(
            frame,
            await sql.all<TrainingOrder>(
              "SELECT * FROM training_orders ORDER BY payment = 'ended', ordered_at DESC LIMIT 500",
            ),
          ),
        );
      }
      const one = /^\/training\/(sub_[A-Za-z0-9_]{1,80})(\/package)?$/.exec(
        path,
      );
      const row = one ? await getOrder(sql, one[1] as string) : null;
      if (!one || !row) return null;
      const target = `training:${row.subscription_id}`;
      if (one[2]) {
        if (method !== "GET") return respond("", 405);
        if (!mayManage) return context.refuse();
        const kept =
          row.package_key && bucket ? await bucket.get(row.package_key) : null;
        await context.audit(
          "training.download",
          target,
          kept ? "ok" : "refused",
        );
        if (!kept) return null;
        return new Response(await kept.text(), {
          headers: {
            "content-type": "application/json; charset=utf-8",
            "content-disposition": `attachment; filename="training-${row.customer_id}.json"`,
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
          },
        });
      }
      if (method === "GET") {
        await context.audit("view", target);
        return respond(orderPage(frame, row, mayManage));
      }
      if (!mayManage) return context.refuse();
      const form = context.form ?? new URLSearchParams();
      const back = redirect(`/training/${row.subscription_id}`);
      if (form.get("action") === "stage") {
        const stage = form.get("stage") as Stage;
        if (!STAGES.includes(stage)) return respond("", 400);
        await sql.run(
          "UPDATE training_orders SET stage = ?, updated_at = ? WHERE subscription_id = ?",
          stage,
          new Date(context.now).toISOString(),
          row.subscription_id,
        );
        await context.audit(
          "training.stage",
          target,
          "ok",
          `${row.stage} to ${stage}`,
        );
        return back;
      }
      if (form.get("action") === "delete" && form.get("sure") === "yes") {
        if (
          !(await forgetPackage(
            sql,
            bucket,
            row,
            session.account.username,
            context.now,
          ))
        )
          return respond(
            orderPage(
              frame,
              row,
              mayManage,
              t(lang, "Not deleted: the package store could not be reached."),
            ),
            503,
          );
        return back;
      }
      return respond("", 400);
    },
  };
}
