/**
 * POST /checkin/stripe/ (stripe/index.php): Stripe's webhook. Each event is checked with the
 * Stripe-Signature header (HMAC-SHA256 with `stripe_webhook_secret`, within 5 minutes) and taken
 * once; if handling it fails part-way, the record is taken back so Stripe's retry is handled.
 * Licences (checkout, invoices, subscription changes), the prepaid phone balance, 24/7 support,
 * further phone numbers, Ark Private Server orders, and the phone add-on bought in the app.
 */

import { hashEquals, hmacHex } from "../crypto";
import { answer, bodyRaw, type Ctx, JSON_HEADERS, type Param } from "../ctx";
import {
  ARK_AGENT_TIERS,
  boardSend,
  intOf,
  licenceEvidence,
  listOf,
  now,
  phoneAddonActive,
  phoneAddonPrice,
  phoneCreditBlocks,
  serverCatalogue,
  signLicense,
  stripeApi,
  subscriptionInterval,
} from "../lib";
import {
  CUSTOMER_ID,
  cutChars,
  field,
  isArray,
  isEmail,
  isoZ,
  jsonDecode,
  phpJson,
  phpTrim,
  type Row,
  str,
} from "../php";
import { orderForOk, paidUntilAtStripe, tellBoard } from "../training";

function reply(status: number, message = "ok"): Response {
  return answer(status, phpJson({ result: message }), JSON_HEADERS);
}

/** An event started this many seconds ago and not finished was cut off. */
const EVENT_CUT_OFF = 120;

/** customer_id_from */
function customerIdFrom(reference: unknown, customer: unknown): string {
  const ref =
    typeof reference === "string" ? phpTrim(reference).toLowerCase() : "";
  if (CUSTOMER_ID.test(ref)) return ref;
  return `stripe-${str(customer)
    .replace(/[^A-Za-z0-9]/g, "")
    .toLowerCase()}`;
}

/** upsert: the row and all its fields in one statement, so nobody reads it half written. */
async function upsert(
  ctx: Ctx,
  subscription: string,
  fields: Record<string, Param>,
  /** Hold the purchase for BlackArk to check, unless it was already released, refused or stopped. */
  hold = false,
): Promise<void> {
  const columns = Object.keys(fields);
  if (columns.some((column) => !/^[a-z_]+$/.test(column)))
    throw new Error("not a column");
  const names = ["subscription_id", "updated_at", ...columns];
  const values = [subscription, now(ctx), ...Object.values(fields)];
  if (hold) {
    names.push("held");
    values.push(1);
  }
  const set = ["updated_at", ...columns].map(
    (column) => `${column} = excluded.${column}`,
  );
  if (hold)
    set.push(
      "held = CASE WHEN licenses.held = 0 THEN 1 ELSE licenses.held END",
    );
  await ctx.db.run(
    `INSERT INTO licenses (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})
      ON CONFLICT (subscription_id) DO UPDATE SET ${set.join(", ")}`,
    ...values,
  );
}

/** stopped: BlackArk refused this purchase (3) or stopped this licence (4). */
async function stopped(ctx: Ctx, subscription: string): Promise<boolean> {
  const held = intOf(
    await ctx.db.value(
      "SELECT held FROM licenses WHERE subscription_id = ?",
      subscription,
    ),
  );
  return held === 3 || held === 4;
}

/** Another Stripe customer with a running licence under the same customer id as this `licenses` row. */
const OTHER_PAYER = `SELECT 1 FROM licenses AS other WHERE other.customer_id = licenses.customer_id
  AND other.subscription_id != licenses.subscription_id AND other.stripe_customer IS NOT NULL
  AND other.stripe_customer != licenses.stripe_customer AND other.status = 'active'
  AND other.held IN (0, 2) AND other.plan IS NOT NULL`;

/** issue: signs a key once the row has its customer and its plan, unless it is held or stopped. */
export async function issue(ctx: Ctx, subscription: string): Promise<void> {
  const db = ctx.db;
  const row = await db.first<Row>(
    "SELECT * FROM licenses WHERE subscription_id = ?",
    subscription,
  );
  if (
    row?.status !== "active" ||
    !row.customer_id ||
    !row.plan ||
    !row.period_end
  )
    return;
  const held = intOf(row.held ?? 0);
  if (held !== 0 && held !== 2) return;
  if (held === 0 && row.stripe_customer) {
    const other = await db.value(
      `SELECT 1 FROM licenses WHERE subscription_id = ? AND EXISTS (${OTHER_PAYER})`,
      subscription,
    );
    if (other) {
      await upsert(ctx, subscription, { held: 1 });
      ctx.log(
        `ark-licence: purchase held, customer id ${row.customer_id} is paid for by another Stripe customer.`,
      );
      return;
    }
  }
  const addons = row.addons ? str(row.addons).split(",") : [];
  if (
    !addons.includes("phone") &&
    (await phoneAddonActive(ctx, str(row.customer_id)))
  )
    addons.push("phone");
  const maxAgents =
    row.max_agents === null || row.max_agents === undefined
      ? null
      : intOf(row.max_agents);
  const signed = await signLicense(
    ctx,
    str(row.customer_id),
    str(row.plan),
    intOf(row.seats),
    addons,
    intOf(row.period_end),
    maxAgents,
    await licenceEvidence(ctx, row),
  );
  // Signing took a moment: the key is kept only if the row is still what was signed and nothing holds
  // or stops it now.
  if (signed)
    await db.run(
      `UPDATE licenses SET license_key = ?, valid_until = ?, signer = ?, signer_retry_at = NULL, updated_at = ?
        WHERE subscription_id = ? AND customer_id = ? AND status = 'active' AND held IN (0, 2)
          AND plan IS ? AND seats IS ? AND max_agents IS ? AND addons IS ? AND period_end IS ?
          AND (held = 2 OR stripe_customer IS NULL OR NOT EXISTS (${OTHER_PAYER}))`,
      signed.key,
      signed.valid_until,
      signed.signer,
      now(ctx),
      subscription,
      str(row.customer_id),
      ...[row.plan, row.seats, row.max_agents, row.addons, row.period_end].map(
        (value) => (value ?? null) as Param,
      ),
    );
}

type Licence = {
  plan: string;
  seats: number;
  max_agents: number | null;
  addons: string;
  period_end: number;
};

/** licence_from: the plan, seats, tier and add-ons the lines stand for, from `stripe_prices`. */
function licenceFrom(
  ctx: Ctx,
  lines: unknown[],
  periodEndOf: (line: Row) => number,
): Licence | null {
  const prices = ctx.cfg<Record<string, unknown>>("stripe_prices", {}) ?? {};
  let plan: string | null = null;
  let seats = 1;
  let maxAgents: number | null = null;
  const addons: string[] = [];
  let periodEnd = 0;
  for (const line of lines) {
    if (!isArray(line)) continue;
    const price = str(
      field(line, "price", "id") ??
        field(line, "pricing", "price_details", "price") ??
        "",
    );
    const map = Object.hasOwn(prices, price) ? prices[price] : undefined;
    if (isArray(map) && map.plan !== undefined && map.plan !== null) {
      plan = str(map.plan);
      seats = Math.max(
        1,
        intOf(map.seats ?? 1) * Math.max(1, intOf(line.quantity ?? 1)),
      );
      maxAgents = ARK_AGENT_TIERS.includes(map.max_agents as number)
        ? intOf(map.max_agents)
        : null;
      for (const addon of listOf(map.addons)) addons.push(str(addon));
    } else if (isArray(map) && map.addon !== undefined && map.addon !== null) {
      addons.push(str(map.addon));
    }
    periodEnd = Math.max(periodEnd, periodEndOf(line));
  }
  if (plan === null) return null;
  return {
    plan,
    seats,
    max_agents: maxAgents,
    addons: [...new Set(addons)].join(","),
    period_end: periodEnd,
  };
}

/** credit_phone: the prepaid block a paid checkout from the buy page carries. */
async function creditPhone(ctx: Ctx, session: Row): Promise<void> {
  const blocks = intOf(field(session, "metadata", "phone_blocks") ?? 0);
  const customer = phpTrim(
    str(session.client_reference_id ?? ""),
  ).toLowerCase();
  if (
    blocks < 1 ||
    session.payment_status !== "paid" ||
    typeof session.id !== "string" ||
    !CUSTOMER_ID.test(customer)
  )
    return;
  await phoneCreditBlocks(ctx, customer, session.id, blocks);
  for (const custom of listOf(session.custom_fields)) {
    const stripeCustomer = session.customer;
    if (
      field(custom, "key") === "autotopup" &&
      field(custom, "dropdown", "value") === "yes" &&
      typeof stripeCustomer === "string" &&
      /^cus_[A-Za-z0-9]+$/.test(stripeCustomer)
    ) {
      await ctx.db.run(
        "UPDATE phone_accounts SET auto_topup = 1, stripe_customer = ? WHERE customer_id = ?",
        stripeCustomer,
        customer,
      );
    }
  }
  const country = str(
    field(session, "customer_details", "address", "country") ?? "",
  ).toUpperCase();
  if (/^[A-Z]{2}$/.test(country)) {
    await ctx.db.run(
      "UPDATE phone_accounts SET country = ? WHERE customer_id = ?",
      country,
      customer,
    );
  }
  const email = str(field(session, "customer_details", "email") ?? "");
  if (ctx.cfg("phone_low_email", false) && isEmail(email)) {
    await ctx.db.run(
      "UPDATE phone_accounts SET email = ? WHERE customer_id = ?",
      email,
      customer,
    );
  }
}

/** The metadata of the object, or of its subscription when the object's own is not of `kind`. */
function metaOf(object: Row, kind: string): Row {
  const own = isArray(object.metadata) ? (object.metadata as Row) : {};
  if (own.kind === kind) return own;
  const fromSub =
    field(object, "subscription_details", "metadata") ??
    field(object, "parent", "subscription_details", "metadata");
  return isArray(fromSub) ? (fromSub as Row) : {};
}

const paidStatus = (object: Row) =>
  object.payment_status === "paid" ||
  object.payment_status === "no_payment_required";
const maxPeriodEnd = (object: Row) =>
  listOf(field(object, "lines", "data")).reduce<number>(
    (max, line) => Math.max(max, intOf(field(line, "period", "end") ?? 0)),
    0,
  );

export async function stripeWebhook(
  request: Request,
  ctx: Ctx,
): Promise<Response> {
  if (request.method !== "POST") return reply(405, "POST only.");
  const secret = ctx.text("stripe_webhook_secret");
  if (secret === "") return reply(503, "Not configured.");
  const raw = await bodyRaw(request, 1048576);
  if (raw === null) return reply(413, "Too large.");
  const body = raw.text;

  // Stripe-Signature: t=<unix>,v1=<hex>[,v1=<hex>…]
  const header = request.headers.get("stripe-signature") ?? "";
  let time = 0;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const trimmed = phpTrim(part);
    const at = trimmed.indexOf("=");
    const name = at < 0 ? trimmed : trimmed.slice(0, at);
    const value = at < 0 ? "" : trimmed.slice(at + 1);
    if (name === "t") time = intOf(value);
    else if (name === "v1") signatures.push(value);
  }
  const expected = await hmacHex(
    secret,
    new Uint8Array([...new TextEncoder().encode(`${time}.`), ...raw.bytes]),
  );
  const valid = signatures.some((signature) => hashEquals(expected, signature));
  const at = ctx.time();
  if (!valid || Math.abs(at - time) > 300) return reply(400, "Bad signature.");

  const event = jsonDecode(body);
  if (
    !isArray(event) ||
    typeof event.id !== "string" ||
    typeof event.type !== "string"
  )
    return reply(400, "Not an event.");
  // Started and finished are recorded apart: an event whose handling was cut off (the Worker stopped,
  // not an error it could catch) is handled again when Stripe sends it again, rather than answered
  // "Already taken". Each credit is taken once by its own reference, and Stripe takes a repeated
  // request of ours once by its key (lib.ts stripeApi).
  const taken = await ctx.db.run(
    `INSERT INTO stripe_events_open (event_id, at) SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM stripe_events WHERE event_id = ?)
      ON CONFLICT (event_id) DO UPDATE SET at = excluded.at WHERE stripe_events_open.at < ?`,
    event.id,
    at,
    event.id,
    at - EVENT_CUT_OFF,
  );
  if (taken.changes === 0) {
    const done = await ctx.db.value(
      "SELECT 1 FROM stripe_events WHERE event_id = ?",
      event.id,
    );
    // Not finished yet: Stripe asks again, and hears then.
    return done
      ? reply(200, "Already taken.")
      : reply(409, "This event is being handled.");
  }
  const eventId = event.id;
  const release = () =>
    ctx.db.run("DELETE FROM stripe_events_open WHERE event_id = ?", eventId);
  ctx.stripeOnce = `event-${event.id}`;
  try {
    const response = await handle(
      ctx,
      event as Row & { id: string; type: string },
      at,
    );
    if (response.status >= 500) await release();
    else
      await ctx.db.batch([
        [
          "INSERT OR IGNORE INTO stripe_events (event_id, received_at) VALUES (?, ?)",
          event.id,
          now(ctx),
        ],
        ["DELETE FROM stripe_events_open WHERE event_id = ?", event.id],
      ]);
    return response;
  } catch (error) {
    // Taken back at once, so Stripe's retry is handled.
    await release();
    throw error;
  }
}

async function handle(
  ctx: Ctx,
  event: Row & { id: string; type: string },
  at: number,
): Promise<Response> {
  const db = ctx.db;
  const object: Row = isArray(field(event, "data", "object"))
    ? (field(event, "data", "object") as Row)
    : {};
  const type = event.type;
  let subscription = str(
    object.subscription ??
      (type === "customer.subscription.deleted" ||
      type === "customer.subscription.updated"
        ? (object.id ?? "")
        : ""),
  );
  if (isArray(object.subscription))
    subscription = str(field(object, "subscription", "id") ?? "");
  if (
    subscription === "" &&
    isArray(field(object, "parent", "subscription_details"))
  ) {
    subscription = str(
      field(object, "parent", "subscription_details", "subscription") ?? "",
    );
  }

  // What team/ finds at Stripe when it next asks is written down now: the app may never ask again.
  if (type === "customer.subscription.deleted" && subscription !== "")
    await db.run(
      "UPDATE subprofile_plans SET status = 'canceled', updated_at = ? WHERE subscription_id = ?",
      at,
      subscription,
    );
  if (
    type === "checkout.session.completed" &&
    metaOf(object, "subprofiles").kind === "subprofiles" &&
    /^sub_[A-Za-z0-9_]+$/.test(subscription)
  )
    await db.run(
      "UPDATE subprofile_plans SET subscription_id = ?, item_id = NULL, status = 'none', updated_at = ? WHERE session_id = ? AND subscription_id IS NOT ?",
      subscription,
      at,
      str(object.id ?? ""),
      subscription,
    );

  // Sub-profiles bought on a checkout of their own: not a licence (M2, 5 Dec 2026).
  if (metaOf(object, "subprofiles").kind === "subprofiles")
    return reply(200, "Sub-profiles: team/ reads them from Stripe.");

  // ---- 24/7 Priority Support -------------------------------------------------------------------
  const supportRow =
    subscription !== ""
      ? await db.first<Row>(
          "SELECT * FROM support_plans WHERE subscription_id = ?",
          subscription,
        )
      : null;
  const supportMeta = metaOf(object, "support_247");
  if (supportRow !== null || supportMeta.kind === "support_247") {
    const licence = async (customer: string) => {
      const row = await db.first<Row>(
        "SELECT plan, status FROM licenses WHERE customer_id = ? ORDER BY updated_at DESC LIMIT 1",
        customer,
      );
      return row
        ? `${str(row.plan)} (${str(row.status)})`
        : "no paid licence on file (trial or not activated)";
    };
    const read = () =>
      db.first<Row>(
        "SELECT * FROM support_plans WHERE subscription_id = ?",
        subscription,
      );
    const order = async (name: string, row: Row | null, who: Row = {}) => {
      const r = row ?? {};
      await boardSend(ctx, "/intake/order", {
        kind: "support_247",
        event: name,
        customerId: str(r.customer_id),
        subscriptionId: str(r.subscription_id),
        status: str(r.status),
        startedAt: isoZ(intOf(r.started_at)),
        paidUntil: r.paid_until ? isoZ(intOf(r.paid_until)) : null,
        licence: await licence(str(r.customer_id)),
        ...who,
      });
    };
    switch (type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const customer = phpTrim(
          str(object.client_reference_id ?? ""),
        ).toLowerCase();
        if (
          !paidStatus(object) ||
          !/^sub_[A-Za-z0-9_]+$/.test(subscription) ||
          !CUSTOMER_ID.test(customer)
        ) {
          return reply(200, "Support order not paid yet, or not complete.");
        }
        await db.run(
          "INSERT OR IGNORE INTO support_plans (subscription_id, customer_id, status, session_id, started_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
          subscription,
          customer,
          "active",
          str(object.id ?? ""),
          at,
          at,
        );
        let company = "";
        for (const custom of listOf(object.custom_fields)) {
          if (field(custom, "key") === "company")
            company = str(field(custom, "text", "value") ?? "");
        }
        const details = isArray(object.customer_details)
          ? (object.customer_details as Row)
          : {};
        const cut = (text: string) => cutChars(phpTrim(text), 200);
        await order("started", await read(), {
          name: cut(str(details.name ?? "")),
          company: cut(company),
          email: isEmail(str(details.email ?? "")) ? str(details.email) : "",
        });
        return reply(200, "Support ordered.");
      }
      case "invoice.paid":
        if (supportRow !== null) {
          await db.run(
            "UPDATE support_plans SET paid_until = MAX(COALESCE(paid_until, 0), ?), status = CASE status WHEN 'cancelled' THEN status ELSE 'active' END, updated_at = ? WHERE subscription_id = ?",
            maxPeriodEnd(object),
            at,
            subscription,
          );
          await order("renewed", await read());
        }
        return reply(200, "Support paid.");
      case "invoice.payment_failed":
        if (supportRow !== null) {
          await db.run(
            "UPDATE support_plans SET status = 'past_due', updated_at = ? WHERE subscription_id = ? AND status <> 'cancelled'",
            at,
            subscription,
          );
          await order("payment_failed", await read());
        }
        return reply(200, "Support renewal failed.");
      case "customer.subscription.deleted":
        if (supportRow !== null) {
          await db.run(
            "UPDATE support_plans SET status = 'cancelled', updated_at = ? WHERE subscription_id = ?",
            at,
            subscription,
          );
          await order("cancelled", await read());
        }
        return reply(200, "Support cancelled.");
      default:
        return reply(200, "Support event ignored.");
    }
  }

  // ---- Train your agents (19 Dec 2026) ----------------------------------------------------------
  const trainingRow =
    subscription !== ""
      ? await db.first<Row>(
          "SELECT * FROM training_orders WHERE subscription_id = ?",
          subscription,
        )
      : null;
  const trainingMeta = metaOf(object, "training");
  if (trainingRow !== null || trainingMeta.kind === "training") {
    const change = async (sql: string, ...values: Param[]) => {
      if (trainingRow === null) return;
      await db.run(
        `UPDATE training_orders SET ${sql}, updated_at = ? WHERE subscription_id = ? AND status <> 'ended'`,
        ...values,
        at,
        subscription,
      );
      await tellBoard(ctx, subscription);
    };
    switch (type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const customer = phpTrim(
          str(object.client_reference_id ?? ""),
        ).toLowerCase();
        const what = {
          request: str(trainingMeta.request_id ?? ""),
          agents: intOf(trainingMeta.agents),
          sha256: str(trainingMeta.package_sha256 ?? ""),
          cancelHash: str(trainingMeta.cancel_hash ?? ""),
        };
        if (
          !paidStatus(object) ||
          !/^sub_[A-Za-z0-9_]+$/.test(subscription) ||
          !CUSTOMER_ID.test(customer) ||
          trainingMeta.customer_id !== customer ||
          trainingMeta.proven !== "1" ||
          !orderForOk(what)
        ) {
          return reply(200, "Training not paid yet, or not complete.");
        }
        // The invoice's own notice may have come first, when there was no order to write it on.
        await db.run(
          "INSERT OR IGNORE INTO training_orders (subscription_id, customer_id, request_id, agents, package_sha256, cancel_hash, status, session_id, ordered_at, paid_until, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)",
          subscription,
          customer,
          what.request,
          what.agents,
          what.sha256,
          what.cancelHash,
          str(object.id ?? ""),
          at,
          await paidUntilAtStripe(ctx, subscription),
          at,
        );
        await tellBoard(ctx, subscription);
        return reply(200, "Training ordered.");
      }
      case "invoice.paid":
        await change(
          "paid_until = MAX(COALESCE(paid_until, 0), ?), status = CASE status WHEN 'past_due' THEN 'active' ELSE status END",
          maxPeriodEnd(object),
        );
        return reply(200, "Training paid.");
      case "invoice.payment_failed":
        await change(
          "status = CASE status WHEN 'active' THEN 'past_due' ELSE status END",
        );
        return reply(200, "Training payment failed.");
      case "customer.subscription.updated":
        // Cancelled, or taken up again, on the board or at Stripe.
        if (object.cancel_at_period_end === true)
          await change("status = 'ending'");
        else if (trainingRow?.status === "ending" && object.status === "active")
          await change("status = 'active'");
        return reply(200, "Training changed.");
      case "customer.subscription.deleted":
        await change("status = 'ended'");
        return reply(200, "Training ended.");
      default:
        return reply(200, "Training event ignored.");
    }
  }

  // ---- One more phone number ---------------------------------------------------------------------
  const numberRow =
    subscription !== ""
      ? await db.first<Row>(
          "SELECT * FROM phone_numbers WHERE subscription_id = ?",
          subscription,
        )
      : null;
  if (
    numberRow !== null ||
    metaOf(object, "phone_number").kind === "phone_number"
  ) {
    switch (type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const customer = phpTrim(
          str(object.client_reference_id ?? ""),
        ).toLowerCase();
        if (
          !paidStatus(object) ||
          !/^sub_[A-Za-z0-9_]+$/.test(subscription) ||
          !CUSTOMER_ID.test(customer)
        ) {
          return reply(200, "Number order not paid yet, or not complete.");
        }
        await db.run(
          "INSERT OR IGNORE INTO phone_numbers (subscription_id, customer_id, status, session_id, ordered_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
          subscription,
          customer,
          "setting_up",
          str(object.id ?? ""),
          at,
          at,
        );
        ctx.log(
          `ark-phone: one more number ordered for ${customer}: buy it, add its line to the relay, then attach it.`,
        );
        return reply(200, "Number ordered.");
      }
      case "invoice.paid":
        if (numberRow !== null) {
          const periodEnd = maxPeriodEnd(object);
          if (periodEnd > intOf(numberRow.paid_until)) {
            await db.run(
              "UPDATE phone_numbers SET paid_until = ?, updated_at = ? WHERE subscription_id = ?",
              periodEnd,
              at,
              subscription,
            );
          }
        }
        return reply(200, "Number paid.");
      case "customer.subscription.deleted":
        if (numberRow !== null) {
          await db.run(
            "UPDATE phone_numbers SET status = 'cancelled', line_token = NULL, install_id = NULL, updated_at = ? WHERE subscription_id = ?",
            at,
            subscription,
          );
          ctx.log(
            `ark-phone: number ${str(numberRow.number ?? "")} of ${str(numberRow.customer_id)} cancelled: remove its line at the relay.`,
          );
        }
        return reply(200, "Number cancelled.");
      default:
        return reply(200, "Number event ignored.");
    }
  }

  // ---- Ark Private Server ----------------------------------------------------------------------
  const serverRow =
    subscription !== ""
      ? await db.first<Row>(
          "SELECT * FROM private_servers WHERE subscription_id = ?",
          subscription,
        )
      : null;
  const serverMeta = metaOf(object, "private_server");
  if (serverRow !== null || serverMeta.kind === "private_server") {
    switch (type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const customer = phpTrim(
          str(object.client_reference_id ?? ""),
        ).toLowerCase();
        const tier = str(serverMeta.server_tier ?? "");
        if (
          !paidStatus(object) ||
          !/^sub_[A-Za-z0-9_]+$/.test(subscription) ||
          !CUSTOMER_ID.test(customer) ||
          !Object.hasOwn(serverCatalogue(), tier)
        ) {
          return reply(200, "Server order not paid yet, or not complete.");
        }
        await db.run(
          "INSERT OR IGNORE INTO private_servers (subscription_id, customer_id, tier, status, session_id, ordered_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          subscription,
          customer,
          tier,
          "setting_up",
          str(object.id ?? ""),
          at,
          at,
        );
        ctx.log(
          `ark-server: new order ${tier} for ${customer}: set it up, then attach it.`,
        );
        return reply(200, "Server ordered.");
      }
      case "invoice.paid":
        if (serverRow !== null) {
          const periodEnd = maxPeriodEnd(object);
          if (periodEnd > intOf(serverRow.paid_until)) {
            await db.run(
              "UPDATE private_servers SET paid_until = ?, updated_at = ? WHERE subscription_id = ?",
              periodEnd,
              at,
              subscription,
            );
          }
        }
        return reply(200, "Server paid.");
      case "customer.subscription.deleted":
        if (serverRow !== null) {
          await db.run(
            "UPDATE private_servers SET status = 'cancelled', updated_at = ? WHERE subscription_id = ?",
            at,
            subscription,
          );
        }
        return reply(200, "Server cancelled.");
      default:
        return reply(200, "Server event ignored.");
    }
  }

  // ---- The phone add-on bought in the app (15 Dec 2026) --------------------------------------
  const addonRow =
    subscription !== ""
      ? await db.first<Row>(
          "SELECT * FROM phone_addons WHERE subscription_id = ? AND mode = 'subscription'",
          subscription,
        )
      : null;
  const addonMeta = metaOf(object, "phone_addon");
  const addonOrder = async (customer: string, name: string) => {
    const row = await db.first<Row>(
      "SELECT * FROM phone_addons WHERE customer_id = ?",
      customer,
    );
    if (!row) return;
    await boardSend(ctx, "/intake/order", {
      kind: "phone_addon",
      event: name,
      customerId: customer,
      mode: str(row.mode),
      subscriptionId: str(row.subscription_id ?? ""),
      status: str(row.status),
      startedAt: isoZ(intOf(row.started_at)),
    });
  };
  const reissue = async (customer: string) => {
    const rows = await db.all<{ subscription_id: string }>(
      "SELECT subscription_id FROM licenses WHERE customer_id = ? AND status = 'active'",
      customer,
    );
    for (const row of rows) await issue(ctx, str(row.subscription_id));
  };
  if (addonRow !== null || addonMeta.kind === "phone_addon") {
    switch (type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const customer = phpTrim(
          str(object.client_reference_id ?? ""),
        ).toLowerCase();
        const session = str(object.id ?? "");
        const mode = str(addonMeta.mode ?? "");
        if (
          !paidStatus(object) ||
          !CUSTOMER_ID.test(customer) ||
          session === "" ||
          (addonMeta.customer_id ?? "") !== customer ||
          (mode !== "item" && mode !== "subscription")
        ) {
          return reply(200, "Phone add-on not paid yet, or not complete.");
        }
        if ((addonMeta.proven ?? "") !== "1") {
          ctx.log(
            `ark-phone: a phone add-on checkout for ${customer} did not come from a signed link: check it in Stripe.`,
          );
          return reply(200, "Phone add-on not from a signed link.");
        }
        await creditPhone(ctx, object);
        const known = await db.first<Row>(
          "SELECT * FROM phone_addons WHERE customer_id = ?",
          customer,
        );
        if (
          known &&
          str(known.session_id) === session &&
          (known.status === "active" || known.status === "past_due")
        ) {
          return reply(200, "Phone add-on already on.");
        }
        const save = (values: Param[]) =>
          db.run(
            `INSERT INTO phone_addons (customer_id, mode, subscription_id, item_id, session_id, status, started_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(customer_id) DO UPDATE SET mode = excluded.mode, subscription_id = excluded.subscription_id, item_id = excluded.item_id,
             session_id = excluded.session_id, status = excluded.status, started_at = excluded.started_at, updated_at = excluded.updated_at`,
            ...values,
          );
        if (mode === "subscription") {
          if (!/^sub_[A-Za-z0-9_]+$/.test(subscription))
            return reply(200, "Phone add-on without its subscription.");
          await save([
            customer,
            "subscription",
            subscription,
            null,
            session,
            "active",
            at,
            at,
          ]);
          await reissue(customer);
          await addonOrder(customer, "started");
          return reply(200, "Phone add-on on, on its own subscription.");
        }
        const licence = str(addonMeta.subscription_id ?? "");
        const mine = await db.value(
          "SELECT 1 FROM licenses WHERE subscription_id = ? AND customer_id = ? AND status = 'active'",
          licence,
          customer,
        );
        const price = mine
          ? phoneAddonPrice(
              ctx,
              (await subscriptionInterval(ctx, licence)) ?? "month",
            )
          : null;
        let itemId = "";
        if (price !== null) {
          const item = await stripeApi(ctx, "/v1/subscription_items", {
            subscription: licence,
            price,
            quantity: 1,
            proration_behavior: "always_invoice",
            payment_behavior: "pending_if_incomplete",
            metadata: { kind: "phone_addon", customer_id: customer },
          });
          itemId = item ? str(item.id ?? "") : "";
        }
        if (!/^si_[A-Za-z0-9_]+$/.test(itemId)) {
          await save([
            customer,
            "item",
            licence,
            null,
            session,
            "failed",
            at,
            at,
          ]);
          ctx.log(
            `ark-phone: the phone add-on for ${customer} was paid, but Stripe did not add it to ${licence}: add it by hand.`,
          );
          await addonOrder(customer, "failed");
          return reply(200, "Phone add-on paid, not added.");
        }
        await save([
          customer,
          "item",
          licence,
          itemId,
          session,
          "active",
          at,
          at,
        ]);
        const list = str(
          await db.value(
            "SELECT addons FROM licenses WHERE subscription_id = ?",
            licence,
          ),
        )
          .split(",")
          .filter((a) => a !== "" && a !== "0");
        if (!list.includes("phone")) list.push("phone");
        await upsert(ctx, licence, { addons: list.join(",") });
        await issue(ctx, licence);
        await addonOrder(customer, "started");
        return reply(200, "Phone add-on on, on the licence subscription.");
      }
      case "invoice.paid":
        if (addonRow !== null) {
          await db.run(
            "UPDATE phone_addons SET status = 'active', updated_at = ? WHERE customer_id = ? AND status = 'past_due'",
            at,
            str(addonRow.customer_id),
          );
          if (addonRow.status === "past_due")
            await addonOrder(str(addonRow.customer_id), "renewed");
        }
        return reply(200, "Phone add-on paid.");
      case "invoice.payment_failed":
        if (addonRow !== null && addonRow.status === "active") {
          await db.run(
            "UPDATE phone_addons SET status = 'past_due', updated_at = ? WHERE customer_id = ?",
            at,
            str(addonRow.customer_id),
          );
          await addonOrder(str(addonRow.customer_id), "payment_failed");
        }
        return reply(200, "Phone add-on renewal failed.");
      case "customer.subscription.updated":
        if (addonRow !== null) {
          const state = str(object.status ?? "");
          const next =
            state === "active" || state === "trialing"
              ? "active"
              : state === "past_due"
                ? "past_due"
                : [
                      "unpaid",
                      "paused",
                      "canceled",
                      "incomplete_expired",
                    ].includes(state)
                  ? "cancelled"
                  : null;
          if (next !== null && next !== str(addonRow.status)) {
            await db.run(
              "UPDATE phone_addons SET status = ?, updated_at = ? WHERE customer_id = ?",
              next,
              at,
              str(addonRow.customer_id),
            );
            await reissue(str(addonRow.customer_id));
            await addonOrder(
              str(addonRow.customer_id),
              next === "active"
                ? "renewed"
                : next === "past_due"
                  ? "payment_failed"
                  : "cancelled",
            );
          }
        }
        return reply(200, "Phone add-on updated.");
      case "customer.subscription.deleted":
        if (addonRow !== null) {
          await db.run(
            "UPDATE phone_addons SET status = 'cancelled', updated_at = ? WHERE customer_id = ?",
            at,
            str(addonRow.customer_id),
          );
          await reissue(str(addonRow.customer_id));
          await addonOrder(str(addonRow.customer_id), "cancelled");
        }
        return reply(200, "Phone add-on cancelled.");
      default:
        return reply(200, "Phone add-on event ignored.");
    }
  }

  // ---- Licences -----------------------------------------------------------------------------------
  switch (type) {
    case "checkout.session.async_payment_succeeded":
      await creditPhone(ctx, object);
      return reply(200);
    case "checkout.session.completed": {
      await creditPhone(ctx, object);
      if (subscription === "") return reply(200, "Not a subscription.");
      const stripeCustomer = str(object.customer ?? "");
      await upsert(
        ctx,
        subscription,
        {
          customer_id: customerIdFrom(
            object.client_reference_id ?? null,
            object.customer ?? "",
          ),
          session_id: str(object.id ?? ""),
          session_at: at,
          stripe_customer: /^cus_[A-Za-z0-9]+$/.test(stripeCustomer)
            ? stripeCustomer
            : null,
        },
        // A licence not bought through a link blackark.uk signed is held for BlackArk to check (H2).
        field(object, "metadata", "proven") !== "1",
      );
      await issue(ctx, subscription);
      return reply(200);
    }
    case "invoice.paid": {
      if (field(object, "metadata", "kind") === "phone_topup") {
        const customer = str(
          field(object, "metadata", "customer_id") ?? "",
        ).toLowerCase();
        if (CUSTOMER_ID.test(customer) && typeof object.id === "string") {
          await phoneCreditBlocks(
            ctx,
            customer,
            object.id,
            intOf(field(object, "metadata", "phone_blocks") ?? 1),
          );
        }
        return reply(200);
      }
      if (subscription === "") return reply(200, "Not a subscription.");
      const licence = licenceFrom(
        ctx,
        listOf(field(object, "lines", "data")),
        (line) => intOf(field(line, "period", "end") ?? 0),
      );
      if (licence === null)
        return reply(200, "No price in this invoice is in the price table.");
      const fields: Record<string, Param> = {
        plan: licence.plan,
        seats: licence.seats,
        max_agents: licence.max_agents,
        addons: licence.addons,
        period_end: licence.period_end || intOf(object.period_end ?? 0),
      };
      if (!(await stopped(ctx, subscription))) fields.status = "active";
      await upsert(ctx, subscription, fields);
      await issue(ctx, subscription);
      return reply(200);
    }
    case "customer.subscription.updated": {
      const id = str(object.id ?? "");
      if (!/^sub_[A-Za-z0-9_]+$/.test(id))
        return reply(200, "Not a subscription.");
      const items = listOf(field(object, "items", "data"));
      const licence = licenceFrom(ctx, items, (item) =>
        intOf(item.current_period_end ?? 0),
      );
      if (licence === null)
        return reply(
          200,
          "No price in this subscription is in the price table.",
        );
      const itemIds = items.map((item) =>
        isArray(item) ? str(item.id ?? "") : "",
      );
      const onItem = await db.all<Row>(
        "SELECT customer_id, item_id FROM phone_addons WHERE subscription_id = ? AND mode = 'item' AND status IN ('active', 'past_due')",
        id,
      );
      for (const one of onItem) {
        if (!itemIds.includes(str(one.item_id))) {
          await db.run(
            "UPDATE phone_addons SET status = 'cancelled', updated_at = ? WHERE customer_id = ?",
            at,
            str(one.customer_id),
          );
          await addonOrder(str(one.customer_id), "cancelled");
          licence.addons = licence.addons
            .split(",")
            .filter((a) => a !== "phone")
            .join(",");
        }
      }
      const status = str(object.status ?? "");
      const fields: Record<string, Param> = {
        plan: licence.plan,
        seats: licence.seats,
        max_agents: licence.max_agents,
        addons: licence.addons,
      };
      const periodEnd =
        licence.period_end || intOf(object.current_period_end ?? 0);
      const paidTo = intOf(
        await db.value(
          "SELECT period_end FROM licenses WHERE subscription_id = ?",
          id,
        ),
      );
      if (periodEnd > 0 && paidTo > 0 && periodEnd < paidTo)
        fields.period_end = periodEnd;
      if (["canceled", "unpaid", "incomplete_expired"].includes(status))
        fields.status = "canceled";
      else if (status === "past_due") fields.status = "past_due";
      await upsert(ctx, id, fields);
      await issue(ctx, id);
      return reply(200);
    }
    case "invoice.payment_failed":
      if (subscription !== "")
        await upsert(ctx, subscription, { status: "past_due" });
      return reply(200);
    case "customer.subscription.deleted":
      if (subscription !== "") {
        await upsert(ctx, subscription, { status: "canceled" });
        await db.run(
          "UPDATE phone_addons SET status = 'cancelled', updated_at = ? WHERE subscription_id = ? AND mode = 'item'",
          at,
          subscription,
        );
      }
      return reply(200);
    default:
      return reply(200, "Ignored.");
  }
}
