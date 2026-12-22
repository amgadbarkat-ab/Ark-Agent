/**
 * "Train your agents" (Amgad, 19 Dec 2026): what the payment page, Stripe's notices and the app's
 * endpoint share. Only on this Worker: the PHP it replaces answers that training is not offered.
 */
import {
  TRAINING_TIERS,
  type TrainingTier,
  trainingTier,
} from "../../shared/training";
import { base64url, hashEquals, hmac } from "./crypto";
import type { Ctx } from "./ctx";
import {
  ARK_BUY_LINK_SECONDS,
  boardSend,
  buyLinkSecret,
  intOf,
  listOf,
  stripeGet,
} from "./lib";
import { field, isArray, isoZ, type Row, rawurlencode, str } from "./php";

export const REQUEST_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const HASH = /^[0-9a-f]{64}$/;
const PRICE = /^price_[A-Za-z0-9]{1,80}$/;

const priceIds = (ctx: Ctx): Row => {
  const all = field(ctx.cfg("stripe_buy", {}), "training");
  return isArray(all) ? (all as Row) : {};
};

/** Whether it is on sale: every tier has its price, and there is a board to send packages to. */
export function trainingOpen(ctx: Ctx): boolean {
  const ids = priceIds(ctx);
  return (
    TRAINING_TIERS.every((tier) => PRICE.test(str(ids[tier.key] ?? ""))) &&
    /^https?:\/\/.+\/intake\/app$/.test(ctx.text("intake_url")) &&
    ctx.text("intake_secret").length >= 32
  );
}

/** The tier for this many employees and its Stripe price, once Stripe says it charges what we show. */
export async function trainingPrice(
  ctx: Ctx,
  agents: number,
): Promise<{ tier: TrainingTier; price: string } | null> {
  const tier = trainingTier(agents);
  if (!tier || !trainingOpen(ctx)) return null;
  const id = str(priceIds(ctx)[tier.key]);
  const price = await stripeGet(ctx, `/v1/prices/${id}`, {});
  if (
    price?.id !== id ||
    price.active !== true ||
    intOf(price.unit_amount, -1) !== tier.monthlyCents ||
    str(price.currency).toLowerCase() !== "eur" ||
    field(price, "recurring", "interval") !== "month"
  ) {
    ctx.log(
      `ark-training: the Stripe price for "${tier.key}" is missing or differs from the offer.`,
    );
    return null;
  }
  return { tier, price: id };
}

/** Until when Stripe says a subscription is paid; null when it does not answer. */
export async function paidUntilAtStripe(
  ctx: Ctx,
  subscription: string,
): Promise<number | null> {
  const found = await stripeGet(ctx, `/v1/subscriptions/${subscription}`, {});
  const end = Math.max(
    intOf(found?.current_period_end),
    ...listOf(field(found, "items", "data")).map((item) =>
      intOf(field(item, "current_period_end")),
    ),
  );
  return end > 0 ? end : null;
}

/** What a payment is for: one package, by its hash, with so many employees in it. */
export type TrainingOrderFor = {
  request: string;
  agents: number;
  sha256: string;
  cancelHash: string;
};

const trainingToken = async (
  ctx: Ctx,
  customer: string,
  expires: number,
  what: TrainingOrderFor,
): Promise<string | null> => {
  const secret = buyLinkSecret(ctx);
  return secret === null
    ? null
    : base64url(
        await hmac(
          secret,
          `training|${customer}|${expires}|${what.request}|${what.agents}|${what.sha256}|${what.cancelHash}`,
        ),
      );
};

/** The payment page for this one package. Every part of it is signed: a changed one opens nothing. */
export async function trainingBuyUrl(
  ctx: Ctx,
  customer: string,
  what: TrainingOrderFor,
): Promise<string | null> {
  const expires = ctx.time() + ARK_BUY_LINK_SECONDS;
  const token = await trainingToken(ctx, customer, expires, what);
  return token === null
    ? null
    : `${ctx.base()}/buy/?customer=${rawurlencode(customer)}&e=${expires}&t=${token}&training=${what.agents}&request=${what.request}&package=${what.sha256}&cancel=${what.cancelHash}`;
}

/** What a payment page's address is for, when blackark.uk signed exactly that and it has not run out. */
export async function trainingFromLink(
  ctx: Ctx,
  customer: string,
  query: URLSearchParams,
): Promise<TrainingOrderFor | null> {
  const get = (name: string) => query.get(name) ?? "";
  const expires = get("e");
  const what = {
    request: get("request"),
    agents: Number(get("training")),
    sha256: get("package"),
    cancelHash: get("cancel"),
  };
  if (
    !/^[0-9]{1,12}$/.test(expires) ||
    !/^[1-9][0-9]?$/.test(get("training")) ||
    !orderForOk(what) ||
    Number(expires) < ctx.time() ||
    Number(expires) > ctx.time() + ARK_BUY_LINK_SECONDS + 300
  )
    return null;
  const want = await trainingToken(ctx, customer, Number(expires), what);
  return want !== null && hashEquals(want, get("t")) ? what : null;
}

export const orderForOk = (
  what: {
    [part in keyof TrainingOrderFor]: unknown;
  },
): what is TrainingOrderFor =>
  typeof what.request === "string" &&
  REQUEST_ID.test(what.request) &&
  typeof what.agents === "number" &&
  trainingTier(what.agents) !== null &&
  typeof what.sha256 === "string" &&
  HASH.test(what.sha256) &&
  typeof what.cancelHash === "string" &&
  HASH.test(what.cancelHash);

/** This customer's training that has not ended. */
export const runningTraining = (ctx: Ctx, customer: string) =>
  ctx.db.first<Row>(
    "SELECT * FROM training_orders WHERE customer_id = ? AND status <> 'ended' ORDER BY ordered_at DESC LIMIT 1",
    customer,
  );

/** An order as the Control Board is told of it. */
export const boardOrder = (row: Row): Row => ({
  kind: "training",
  customerId: str(row.customer_id),
  subscriptionId: str(row.subscription_id),
  requestId: str(row.request_id),
  agents: intOf(row.agents),
  status: str(row.status),
  orderedAt: isoZ(intOf(row.ordered_at)),
  paidUntil: row.paid_until ? isoZ(intOf(row.paid_until)) : null,
});

/** Tells the board how an order stands now; it waits in the outbox if the board is away. */
export async function tellBoard(ctx: Ctx, subscription: string): Promise<void> {
  const row = await ctx.db.first<Row>(
    "SELECT * FROM training_orders WHERE subscription_id = ?",
    subscription,
  );
  if (row) await boardSend(ctx, "/intake/order", boardOrder(row));
}
