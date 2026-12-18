/**
 * What the signer reads from Stripe, with its own RESTRICTED key (read access to subscriptions and
 * checkout sessions, nothing else): only GET requests, never a change.
 *
 * The price table is blackark.uk's `stripe_prices` (config.php) as JSON, set on the Worker with
 * `wrangler secret put STRIPE_PRICES`: which plan, seats per quantity, tier and add-ons each price is.
 */

export type PriceEntry = {
  plan?: string;
  seats?: number;
  max_agents?: number;
  addons?: string[];
  addon?: string;
  interval?: string;
};
export type PriceTable = Record<string, PriceEntry>;

export type Subscription = {
  id: string;
  status: string;
  /** Stripe's customer (cus_…). */
  stripeCustomer: string | null;
  /** The customer id blackark.uk's buy page put in the subscription's metadata. */
  metadataCustomer: string | null;
  items: { price: string; quantity: number; periodEnd: number }[];
  periodEnd: number;
};

export type Session = {
  id: string;
  clientReference: string | null;
  subscription: string | null;
};

/** What a subscription pays for, worked out as blackark.uk's webhook does (stripe/ licence_from). */
export type Bought = {
  plan: string | null;
  seats: number;
  maxAgents: number | null;
  addons: string[];
  periodEnd: number;
};

export const TIERS = [5, 10, 20];

/** Stripe could not be asked: the signer answers 503 and signs nothing. */
export class StripeUnreachable extends Error {}

export function parsePrices(text: string | undefined): PriceTable | null {
  if (!text?.trim()) return null;
  try {
    const table = JSON.parse(text) as unknown;
    if (!table || typeof table !== "object" || Array.isArray(table))
      return null;
    return table as PriceTable;
  } catch {
    return null;
  }
}

export function bought(sub: Subscription, prices: PriceTable): Bought {
  let plan: string | null = null;
  let seats = 1;
  let maxAgents: number | null = null;
  const addons: string[] = [];
  for (const item of sub.items) {
    const entry = prices[item.price];
    if (entry?.plan) {
      plan = entry.plan;
      seats = Math.max(1, (entry.seats ?? 1) * Math.max(1, item.quantity));
      maxAgents = TIERS.includes(entry.max_agents ?? -1)
        ? (entry.max_agents as number)
        : null;
      for (const addon of entry.addons ?? []) addons.push(addon);
    } else if (entry?.addon) {
      addons.push(entry.addon);
    }
  }
  return {
    plan,
    seats,
    maxAgents,
    addons: [...new Set(addons)],
    periodEnd: sub.periodEnd,
  };
}

/**
 * Whether the subscription is this customer's, as blackark.uk knows its customers: the customer id
 * its buy page wrote into the subscription's metadata; otherwise the checkout that started it, made
 * for this customer (client_reference_id); otherwise, for a purchase with neither, the Stripe
 * customer's own id as blackark.uk names it ("stripe-" and its letters and digits, lower case).
 * A metadata customer id that names someone else is never overruled.
 */
export function ownedBy(
  sub: Subscription,
  customer: string,
  session: Session | null,
): boolean {
  if (sub.metadataCustomer) return sub.metadataCustomer === customer;
  if (session && session.subscription === sub.id)
    return session.clientReference === customer;
  return (
    sub.stripeCustomer !== null &&
    customer ===
      `stripe-${sub.stripeCustomer.replace(/[^A-Za-z0-9]/g, "").toLowerCase()}`
  );
}

const ID = /^[A-Za-z0-9_]{3,255}$/;

export function stripeReader(options: {
  key: string;
  api: string;
  fetch: typeof fetch;
}) {
  async function get(path: string): Promise<Record<string, unknown> | null> {
    let response: Response;
    try {
      response = await options.fetch(`${options.api}${path}`, {
        method: "GET",
        headers: { authorization: `Bearer ${options.key}` },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new StripeUnreachable("Stripe could not be reached.");
    }
    if (response.status === 404) return null;
    if (!response.ok)
      throw new StripeUnreachable(`Stripe answered ${response.status}.`);
    try {
      return (await response.json()) as Record<string, unknown>;
    } catch {
      throw new StripeUnreachable("Stripe's answer was not JSON.");
    }
  }

  return {
    async subscription(id: string): Promise<Subscription | null> {
      if (!id.startsWith("sub_") || !ID.test(id)) return null;
      const raw = await get(`/v1/subscriptions/${id}`);
      if (!raw || raw.id !== id) return null;
      const metadata = (raw.metadata ?? {}) as Record<string, unknown>;
      const data = ((raw.items as { data?: unknown[] } | undefined)?.data ??
        []) as Record<string, unknown>[];
      const items = data.map((item) => ({
        price: String((item.price as { id?: unknown } | undefined)?.id ?? ""),
        quantity: Number(item.quantity ?? 1) || 1,
        periodEnd: Number(item.current_period_end ?? 0) || 0,
      }));
      // Newer API versions keep the period on each item, older ones on the subscription.
      const periodEnd = Math.max(
        Number(raw.current_period_end ?? 0) || 0,
        ...items.map((item) => item.periodEnd),
      );
      const customer = raw.customer;
      return {
        id,
        status: String(raw.status ?? ""),
        stripeCustomer:
          typeof customer === "string"
            ? customer
            : typeof (customer as { id?: unknown } | null)?.id === "string"
              ? (customer as { id: string }).id
              : null,
        metadataCustomer:
          typeof metadata.customer_id === "string" && metadata.customer_id
            ? metadata.customer_id.trim().toLowerCase()
            : null,
        items,
        periodEnd,
      };
    },

    async session(id: string): Promise<Session | null> {
      if (!id.startsWith("cs_") || !ID.test(id)) return null;
      const raw = await get(`/v1/checkout/sessions/${id}`);
      if (!raw) return null;
      const subscription = raw.subscription;
      return {
        id,
        clientReference:
          typeof raw.client_reference_id === "string"
            ? raw.client_reference_id.trim().toLowerCase()
            : null,
        subscription:
          typeof subscription === "string"
            ? subscription
            : typeof (subscription as { id?: unknown } | null)?.id === "string"
              ? (subscription as { id: string }).id
              : null,
      };
    },
  };
}

export type StripeReader = ReturnType<typeof stripeReader>;
