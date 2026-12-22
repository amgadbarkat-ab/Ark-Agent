/**
 * "Train your agents" (Amgad, 19 Dec 2026): what the payment page, Stripe's notices and the app's
 * endpoint share. Only on this Worker: the PHP it replaces answers that training is not offered.
 */
import {
  TRAINING_TIERS,
  type TrainingTier,
  trainingTier,
} from "../../shared/training";
import type { Ctx } from "./ctx";
import { boardSend, intOf, listOf, stripeGet } from "./lib";
import { field, isArray, isoZ, type Row, str } from "./php";

export const REQUEST_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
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
