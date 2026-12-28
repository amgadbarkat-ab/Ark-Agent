/**
 * Managing every customer from the board (Amgad, 4 Dec 2026: "not only to show, but also to allow
 * us to manage each and every subscription, payment, account, real control").
 *
 * PAGES
 *   /customers/<id>/manage  the customer's whole record, read live from blackark.uk (checkin/board/),
 *                           with Stripe's view of each subscription, and a form for every action
 *   /numbers                every phone number order, flagged when one needs staff, and every line on
 *                           the phone relay with its carrier (read-only; changed with the relay's CLI)
 *   /servers                every Ark Private Server order, flagged when one needs staff
 *
 * ACTIONS. POST /customers/<id>/act, with the CSRF token. Only an owner or an admin acts (the
 * `manage` permission, Amgad's choice of 4 Dec); one person is enough, refunds included. Each action
 * is written to this board's audit log before and after, and blackark.uk logs its own. A Stripe
 * action is taken only on a subscription that blackark.uk's record says is this customer's.
 *
 * KEYS. blackark.uk's actions are signed with BOARD_SECRET (its own, not the export's); Stripe's with
 * STRIPE_WRITE_KEY, a restricted key BlackArk makes with Subscriptions, Invoices and Refunds (write).
 * Neither ever reaches a page. Without a key, its actions are shown as not connected.
 */
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import {
  type Context,
  CUSTOMER_ID,
  type Extension,
  redirect,
  respond,
} from "./board";
import type { ActionId } from "./capabilities";
import { type Html, html } from "./html";
import { type Lang, money, t, when } from "./i18n";
import * as pages from "./pages";
import { dayEnd, requestLinks } from "./request-links";
import { can } from "./roles";
import type { CheckinExport, RelayLine } from "./sources";
import type { Sql } from "./sql";
import type { BillingSnapshot } from "./stripe";
import { customerRows } from "./summary";

export type ManageOptions = {
  /** blackark.uk's checkin/board/, and the secret it shares with this board. */
  blackark: { url: string; secret: string } | null;
  /** Stripe, with a restricted key that can write. */
  stripe: { key: string; base?: string } | null;
  /** The prices an owner may move a subscription to, by Stripe price id, with their names. */
  prices?: Record<string, string>;
  fetch?: typeof fetch;
  /** The board's store, where each form's one-time token is kept once it is used. */
  sql?: Sql;
};

/** One customer's record at blackark.uk, as checkin/board/ answers it. Never a key or a token. */
export type CustomerDetail = {
  customerId: string;
  licences: {
    subscriptionId: string;
    stripeCustomer: string | null;
    plan: string | null;
    seats: number | null;
    maxAgents: number | null;
    addons: string[];
    status: string;
    held: number;
    periodEnd: string | null;
    validUntil: string | null;
    keySigned: boolean;
  }[];
  phone: {
    balanceMils: number;
    state: string;
    autoTopup: boolean;
    /** When the automatic top-up last failed, and Stripe's reason (Security Engineer v0.1.71, F2c). */
    autoTopupFailedAt?: string | null;
    autoTopupFailure?: string | null;
    /** This month's calls, as the app shows them; absent from blackark.uk before v0.1.83. */
    month?: { minutes: number; mils: number };
  } | null;
  ledger: { kind: string; minutes: number; mils: number; at: string }[];
  numbers: {
    subscriptionId: string;
    status: string;
    number: string | null;
    orderedAt: string | null;
    paidUntil: string | null;
    tokenSet: boolean;
    bound: boolean;
  }[];
  servers: {
    subscriptionId: string;
    tier: string;
    status: string;
    orderedAt: string | null;
    paidUntil: string | null;
    baseUrl: string | null;
    model: string | null;
  }[];
  support: {
    subscriptionId: string;
    status: string;
    startedAt: string | null;
    paidUntil: string | null;
  }[];
  subprofiles: {
    subscriptionId: string | null;
    paid: number;
    status: string;
    free: number;
    freeSetHere: { count: number; until: string | null } | null;
  };
  boundInstall: { installId: string; since: string | null } | null;
  /** "Train your agents"; absent from blackark.uk before v0.1.78. */
  training?: {
    subscriptionId: string;
    agents: number;
    status: string;
    orderedAt: string | null;
    paidUntil: string | null;
  }[];
  /** The phone add-on bought in the app (15 Dec 2026); absent from blackark.uk before v0.1.72. */
  phoneAddon?: {
    mode: string;
    subscriptionId: string | null;
    status: string;
    startedAt: string | null;
  } | null;
  trials: {
    installId: string;
    issuedAt: string | null;
    until: string | null;
  }[];
};

export type Result =
  | { ok: true; message: string }
  | { ok: false; error: string };

type Deps = {
  blackark: (body: Record<string, unknown>) => Promise<Record<string, unknown>>;
  stripe: (
    method: "GET" | "POST" | "DELETE",
    path: string,
    form?: Record<string, string>,
    /** Stripe's idempotency key for a change; the same form sent again gives the same key. */
    key?: string,
  ) => Promise<Record<string, unknown>>;
  prices: Record<string, string>;
};

type Input = {
  form: URLSearchParams;
  customerId: string;
  /** The item the form acted on (a licence, number, server or Stripe subscription), checked. */
  target: string;
  actor: string;
};

export type Handler = {
  /** The button, in English (Greek in i18n.ts). */
  label: string;
  /** Shown in red: it costs money or switches something off. */
  danger?: boolean;
  /** Where the form sits: on the customer, or beside one item of theirs. */
  on: "customer" | "licence" | "number" | "server" | "stripe";
  /** Fields beside the hidden ones. */
  fields?: { name: string; label: string; type: string; options?: string[] }[];
  run(input: Input, deps: Deps): Promise<Result>;
};

const text = (form: URLSearchParams, name: string) =>
  (form.get(name) ?? "").trim();

async function viaBlackark(
  deps: Deps,
  body: Record<string, unknown>,
  done: string,
): Promise<Result> {
  const answer = await deps.blackark(body);
  return answer.ok === true
    ? { ok: true, message: done }
    : { ok: false, error: String(answer.error ?? "blackark.uk refused.") };
}

/**
 * The payment of an invoice on Stripe API versions where an invoice no longer names its
 * payment_intent and lists its payments instead (Security Engineer, 5 Dec 2026, L2).
 */
async function paymentOf(
  deps: Deps,
  invoice: string | undefined,
): Promise<string | null> {
  if (!invoice || !/^in_[A-Za-z0-9_]+$/.test(invoice)) return null;
  const list = await deps.stripe(
    "GET",
    `/v1/invoice_payments?invoice=${invoice}&status=paid&limit=1`,
  );
  const first = (
    list.data as { payment?: { payment_intent?: string } }[] | undefined
  )?.[0];
  return first?.payment?.payment_intent ?? null;
}

/**
 * Whether a subscription is billed by the year (the annual plan at 20% off; Amgad, 1 Dec 2026, #192):
 * no refunds, and the service runs to the end of the paid year, so it is never cancelled at once.
 */
async function isAnnual(deps: Deps, subscription: string): Promise<boolean> {
  const sub = await deps.stripe(
    "GET",
    `/v1/subscriptions/${encodeURIComponent(subscription)}`,
  );
  const items = (
    sub.items as
      | { data?: { price?: { recurring?: { interval?: string } | null } }[] }
      | undefined
  )?.data;
  return (items ?? []).some(
    (item) => item.price?.recurring?.interval === "year",
  );
}

/** Stripe's first item of a subscription (one plan per subscription in ArkAgent's checkouts). */
async function firstItem(deps: Deps, subscription: string): Promise<string> {
  const sub = await deps.stripe(
    "GET",
    `/v1/subscriptions/${encodeURIComponent(subscription)}`,
  );
  const items = (sub.items as { data?: { id?: string }[] } | undefined)?.data;
  const id = items?.[0]?.id;
  if (!id) throw new Error("This subscription has no item to change.");
  return id;
}

export const ACTION_HANDLERS: Record<
  Exclude<ActionId, "cases.write" | "training.write">,
  Handler
> = {
  "blackark.licence.issue": {
    label: "Issue a licence",
    on: "customer",
    fields: [
      {
        name: "plan",
        label: "Plan",
        type: "select",
        options: ["agent", "team", "enterprise"],
      },
      { name: "seats", label: "People", type: "number" },
      {
        name: "maxAgents",
        label: "Digital employees per person (Ark Team)",
        type: "select",
        options: ["", "5", "10", "20"],
      },
      { name: "phone", label: "Phone add-on", type: "checkbox" },
      { name: "until", label: "Until", type: "date" },
    ],
    run: ({ form, customerId, actor }, deps) =>
      viaBlackark(
        deps,
        {
          action: "licence.issue",
          actor,
          customerId,
          plan: text(form, "plan"),
          seats: Number.parseInt(text(form, "seats") || "1", 10),
          maxAgents: text(form, "maxAgents")
            ? Number.parseInt(text(form, "maxAgents"), 10)
            : null,
          addons: form.get("phone") ? ["phone"] : [],
          until: dayEnd(text(form, "until")),
        },
        "Licence issued. The app fetches it on its next renewal.",
      ),
  },
  "blackark.licence.extend": {
    label: "Extend",
    on: "licence",
    fields: [{ name: "until", label: "Until", type: "date" }],
    run: ({ form, target, actor }, deps) =>
      viaBlackark(
        deps,
        {
          action: "licence.extend",
          actor,
          subscriptionId: target,
          until: dayEnd(text(form, "until")),
        },
        "Licence extended. The app fetches the new key on its next renewal.",
      ),
  },
  "blackark.licence.cancel": {
    label: "Stop renewing",
    danger: true,
    on: "licence",
    run: ({ target, actor }, deps) =>
      viaBlackark(
        deps,
        { action: "licence.cancel", actor, subscriptionId: target },
        "Licence cancelled: no new key is given; the key on the computer works until its end.",
      ),
  },
  "blackark.licence.release": {
    label: "Release the held purchase",
    on: "licence",
    run: ({ target, actor }, deps) =>
      viaBlackark(
        deps,
        { action: "licence.release", actor, subscriptionId: target },
        "Released: the key is signed.",
      ),
  },
  "blackark.licence.refuse": {
    label: "Refuse the held purchase",
    danger: true,
    on: "licence",
    run: ({ target, actor }, deps) =>
      viaBlackark(
        deps,
        { action: "licence.refuse", actor, subscriptionId: target },
        "Refused. Refund it from this page.",
      ),
  },
  "blackark.phone.credit": {
    label: "Credit or correct the phone balance",
    on: "customer",
    fields: [
      { name: "euros", label: "Euros (minus to take off)", type: "text" },
      { name: "note", label: "Why", type: "text" },
    ],
    run: ({ form, customerId, actor }, deps) => {
      const euros = Number(text(form, "euros").replace(",", "."));
      if (!Number.isFinite(euros) || euros === 0)
        return Promise.resolve({
          ok: false,
          error: "Give an amount in euros.",
        });
      return viaBlackark(
        deps,
        {
          action: "phone.credit",
          actor,
          customerId,
          mils: Math.round(euros * 1000),
          note: text(form, "note"),
        },
        "Phone balance changed.",
      );
    },
  },
  "blackark.phone.autotopup": {
    label: "Automatic top-up",
    on: "customer",
    fields: [
      {
        name: "on",
        label: "Automatic top-up",
        type: "select",
        options: ["on", "off"],
      },
    ],
    run: ({ form, customerId, actor }, deps) =>
      viaBlackark(
        deps,
        {
          action: "phone.autotopup",
          actor,
          customerId,
          on: text(form, "on") === "on",
        },
        "Automatic top-up changed.",
      ),
  },
  "blackark.phone.contact": {
    label: "Low-balance email: address and country",
    on: "customer",
    fields: [
      { name: "email", label: "Email address", type: "text" },
      { name: "country", label: "Country (2 letters, GR)", type: "text" },
    ],
    // A balance paid without a checkout (an invoice) has no address for the low-balance email
    // (Eurodiagnosi, 15 Dec 2026). blackark.uk checks both and that the customer has a balance.
    run: ({ form, customerId, actor }, deps) =>
      viaBlackark(
        deps,
        {
          action: "phone.contact",
          actor,
          customerId,
          email: text(form, "email").trim(),
          country: text(form, "country").trim().toUpperCase(),
        },
        "The low-balance email's address and country are saved.",
      ),
  },
  "blackark.number.attach": {
    label: "Attach the number",
    on: "number",
    fields: [
      { name: "number", label: "Number (+30…)", type: "text" },
      { name: "lineToken", label: "Line token", type: "password" },
    ],
    run: ({ form, target, actor }, deps) =>
      viaBlackark(
        deps,
        {
          action: "number.attach",
          actor,
          subscriptionId: target,
          number: text(form, "number"),
          lineToken: text(form, "lineToken"),
        },
        "Attached. The customer's app offers the number within a few minutes.",
      ),
  },
  "blackark.number.free": {
    label: "Free it for another computer",
    on: "number",
    run: ({ target, actor }, deps) =>
      viaBlackark(
        deps,
        { action: "number.free", actor, subscriptionId: target },
        "Freed: the next computer to set it up takes it.",
      ),
  },
  "blackark.number.relay_removed": {
    label: "Removed at the relay",
    on: "number",
    run: ({ target, actor }, deps) =>
      viaBlackark(
        deps,
        { action: "number.relay_removed", actor, subscriptionId: target },
        "Noted: the line is gone from the relay.",
      ),
  },
  "blackark.server.attach": {
    label: "Attach the server",
    on: "server",
    fields: [
      { name: "baseUrl", label: "Address (https://…/v1)", type: "text" },
      { name: "model", label: "Model", type: "text" },
      { name: "apiKey", label: "Key", type: "password" },
    ],
    run: ({ form, target, actor }, deps) =>
      viaBlackark(
        deps,
        {
          action: "server.attach",
          actor,
          subscriptionId: target,
          baseUrl: text(form, "baseUrl"),
          model: text(form, "model"),
          apiKey: text(form, "apiKey"),
        },
        "Attached. The customer's app picks it up within a few minutes.",
      ),
  },
  "blackark.server.stop": {
    label: "Mark stopped",
    danger: true,
    on: "server",
    run: ({ target, actor }, deps) =>
      viaBlackark(
        deps,
        { action: "server.stop", actor, subscriptionId: target },
        "Marked stopped.",
      ),
  },
  "blackark.team.unbind": {
    label: "Free the sub-profiles from their computer",
    on: "customer",
    run: ({ customerId, actor }, deps) =>
      viaBlackark(
        deps,
        { action: "team.unbind", actor, customerId },
        "Freed: the next computer to ask binds them.",
      ),
  },
  "blackark.subprofiles.free": {
    label: "Free sub-profiles",
    on: "customer",
    fields: [
      { name: "count", label: "How many (0 to stop)", type: "number" },
      { name: "until", label: "Until", type: "date" },
    ],
    run: ({ form, customerId, actor }, deps) =>
      viaBlackark(
        deps,
        {
          action: "subprofiles.free",
          actor,
          customerId,
          count: Number.parseInt(text(form, "count") || "0", 10),
          until: dayEnd(text(form, "until")),
        },
        "Free sub-profiles set.",
      ),
  },
  "stripe.cancel": {
    label: "Cancel at the end of the period",
    danger: true,
    on: "stripe",
    run: async ({ target }, deps) => {
      await deps.stripe("POST", `/v1/subscriptions/${target}`, {
        cancel_at_period_end: "true",
      });
      return { ok: true, message: "It ends at the end of the paid period." };
    },
  },
  "stripe.cancel_now": {
    label: "Cancel now",
    danger: true,
    on: "stripe",
    run: async ({ target }, deps) => {
      if (await isAnnual(deps, target))
        return {
          ok: false,
          error:
            'An annual plan runs to the end of the paid year: use "Cancel at the end of the period".',
        };
      await deps.stripe("DELETE", `/v1/subscriptions/${target}`);
      return { ok: true, message: "Cancelled now." };
    },
  },
  "stripe.resume": {
    label: "Keep it (undo the cancellation)",
    on: "stripe",
    run: async ({ target }, deps) => {
      await deps.stripe("POST", `/v1/subscriptions/${target}`, {
        cancel_at_period_end: "false",
      });
      return { ok: true, message: "It renews again." };
    },
  },
  "stripe.pause": {
    label: "Pause payments",
    danger: true,
    on: "stripe",
    run: async ({ target }, deps) => {
      await deps.stripe("POST", `/v1/subscriptions/${target}`, {
        "pause_collection[behavior]": "void",
      });
      return { ok: true, message: "Payments paused." };
    },
  },
  "stripe.unpause": {
    label: "Resume payments",
    on: "stripe",
    run: async ({ target }, deps) => {
      await deps.stripe("POST", `/v1/subscriptions/${target}`, {
        pause_collection: "",
      });
      return { ok: true, message: "Payments resumed." };
    },
  },
  "stripe.seats": {
    label: "Change the number",
    on: "stripe",
    fields: [{ name: "quantity", label: "Quantity", type: "number" }],
    run: async ({ form, target }, deps) => {
      const quantity = Number.parseInt(text(form, "quantity"), 10);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 500)
        return { ok: false, error: "The quantity is 1 to 500." };
      const item = await firstItem(deps, target);
      await deps.stripe("POST", `/v1/subscription_items/${item}`, {
        quantity: String(quantity),
        proration_behavior: "create_prorations",
      });
      return { ok: true, message: "Changed; Stripe prorates the difference." };
    },
  },
  "stripe.price": {
    label: "Move to another plan",
    on: "stripe",
    fields: [{ name: "price", label: "Plan", type: "price" }],
    run: async ({ form, target }, deps) => {
      const price = text(form, "price");
      if (!(price in deps.prices))
        return { ok: false, error: "Choose one of the plans offered." };
      const item = await firstItem(deps, target);
      await deps.stripe("POST", `/v1/subscription_items/${item}`, {
        price,
        proration_behavior: "create_prorations",
      });
      return {
        ok: true,
        message: `Moved to ${deps.prices[price]}; Stripe prorates the difference.`,
      };
    },
  },
  "stripe.retry": {
    label: "Retry the unpaid invoice",
    on: "stripe",
    run: async ({ target }, deps) => {
      const list = await deps.stripe(
        "GET",
        `/v1/invoices?subscription=${target}&status=open&limit=1`,
      );
      const invoice = (list.data as { id?: string }[] | undefined)?.[0]?.id;
      if (!invoice) return { ok: false, error: "No unpaid invoice." };
      await deps.stripe("POST", `/v1/invoices/${invoice}/pay`, {});
      return { ok: true, message: "Paid." };
    },
  },
  "stripe.refund": {
    label: "Refund",
    danger: true,
    on: "stripe",
    fields: [
      {
        name: "euros",
        label: "Euros (empty: the whole last payment)",
        type: "text",
      },
      { name: "note", label: "Why", type: "text" },
    ],
    run: async ({ form, target, actor }, deps) => {
      const note = text(form, "note");
      if (!note) return { ok: false, error: "Say why, in a sentence." };
      // No refunds on the annual plan (Amgad, 1 Dec 2026, #192): it runs to the end of the paid year.
      if (await isAnnual(deps, target))
        return {
          ok: false,
          error:
            "An annual plan is not refunded: the service stays available until the end of the paid year.",
        };
      const list = await deps.stripe(
        "GET",
        `/v1/invoices?subscription=${target}&status=paid&limit=1`,
      );
      const invoice = (
        list.data as
          | { id?: string; payment_intent?: string; amount_paid?: number }[]
          | undefined
      )?.[0];
      const payment = invoice
        ? (invoice.payment_intent ?? (await paymentOf(deps, invoice.id)))
        : null;
      if (!invoice || !payment)
        return { ok: false, error: "No paid invoice to refund." };
      const euros = text(form, "euros");
      const cents = euros
        ? Math.round(Number(euros.replace(",", ".")) * 100)
        : null;
      if (cents !== null && (!Number.isFinite(cents) || cents <= 0))
        return {
          ok: false,
          error: "Give an amount in euros, or leave it empty.",
        };
      // Never more than the payment (Security Engineer, 5 Dec 2026, L1); Stripe also refuses more
      // than is left after earlier refunds.
      if (cents !== null && cents > (invoice.amount_paid ?? 0))
        return {
          ok: false,
          error: `The last payment was EUR ${((invoice.amount_paid ?? 0) / 100).toFixed(2)}; refund at most that.`,
        };
      await deps.stripe("POST", "/v1/refunds", {
        payment_intent: payment,
        ...(cents ? { amount: String(cents) } : {}),
        "metadata[note]": note.slice(0, 200),
        "metadata[by]": actor,
      });
      return {
        ok: true,
        message: cents
          ? `Refunded EUR ${(cents / 100).toFixed(2)}.`
          : "Refunded the whole last payment.",
      };
    },
  },
};

/** The answer was lost, not the request: doing it again could credit a customer twice. */
const UNSURE =
  "No answer from blackark.uk that this board can trust. It may have been done: refresh this page and look before you do it again.";

const REFUSED = "blackark.uk refused this board's signature.";
const PAUSED =
  "blackark.uk is paused for a moment. Nothing was changed: try again later.";

/** The HMAC both sides use: "<time>.<nonce>.<body>" with the shared secret. */
function sign(secret: string, time: string, nonce: string, body: string) {
  return createHmac("sha256", secret)
    .update(`${time}.${nonce}.${body}`)
    .digest("hex");
}

function sameHex(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function depsFrom(options: ManageOptions): Deps {
  const send = options.fetch ?? fetch;
  return {
    prices: options.prices ?? {},
    async blackark(body) {
      if (!options.blackark) throw new Error("blackark.uk is not connected.");
      const text = JSON.stringify(body);
      const time = String(Math.floor(Date.now() / 1000));
      const nonce = randomBytes(18).toString("base64url");
      const response = await send(options.blackark.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-ark-time": time,
          "x-ark-nonce": nonce,
          "x-ark-signature": sign(options.blackark.secret, time, nonce, text),
        },
        body: text,
      }).catch(() => {
        throw new Error(UNSURE);
      });
      const answer = await response.text();
      const back = response.headers.get("x-ark-signature") ?? "";
      const backTime = response.headers.get("x-ark-time") ?? "";
      // Only an answer signed by blackark.uk, for this request, is believed.
      if (
        !back ||
        !sameHex(sign(options.blackark.secret, backTime, nonce, answer), back)
      )
        throw new Error(
          response.status === 403
            ? REFUSED
            : response.status === 503 && /"paused":true\}$/.test(answer)
              ? PAUSED
              : UNSURE,
        );
      return JSON.parse(answer) as Record<string, unknown>;
    },
    async stripe(method, path, form, key) {
      if (!options.stripe)
        throw new Error("Stripe is not connected for changes.");
      const base = options.stripe.base ?? "https://api.stripe.com";
      const response = await send(`${base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${options.stripe.key}`,
          ...(method === "GET"
            ? {}
            : {
                "content-type": "application/x-www-form-urlencoded",
                "idempotency-key": key ?? randomBytes(16).toString("hex"),
              }),
        },
        ...(method === "GET" ? {} : { body: new URLSearchParams(form ?? {}) }),
      });
      const answer = (await response.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (!response.ok) {
        const message = (answer.error as { message?: string } | undefined)
          ?.message;
        throw new Error(`Stripe: ${message ?? `HTTP ${response.status}`}`);
      }
      return answer;
    },
  };
}

/** Every Stripe subscription blackark.uk says is this customer's. */
function subscriptionsOf(detail: CustomerDetail): Set<string> {
  return new Set(
    [
      ...detail.licences.map((one) => one.subscriptionId),
      ...detail.numbers.map((one) => one.subscriptionId),
      ...detail.servers.map((one) => one.subscriptionId),
      ...detail.support.map((one) => one.subscriptionId),
      ...(detail.training ?? []).map((one) => one.subscriptionId),
      detail.subprofiles.subscriptionId ?? "",
      detail.phoneAddon?.subscriptionId ?? "",
    ].filter((id) => /^sub_[A-Za-z0-9_]+$/.test(id)),
  );
}

/** The item an action names, if it is this customer's. */
function targetOf(
  handler: Handler,
  detail: CustomerDetail,
  target: string,
): boolean {
  switch (handler.on) {
    case "customer":
      return true;
    case "licence":
      return detail.licences.some((one) => one.subscriptionId === target);
    case "number":
      return detail.numbers.some((one) => one.subscriptionId === target);
    case "server":
      return detail.servers.some((one) => one.subscriptionId === target);
    case "stripe":
      return subscriptionsOf(detail).has(target);
  }
}

export function manageExtension(options: ManageOptions): Extension {
  const deps = depsFrom(options);

  async function detailOf(
    customerId: string,
    actor: string,
  ): Promise<CustomerDetail | { error: string }> {
    try {
      const answer = await deps.blackark({
        action: "customer",
        actor,
        customerId,
      });
      if (!Array.isArray(answer.licences))
        return { error: String(answer.error ?? "blackark.uk refused.") };
      return answer as unknown as CustomerDetail;
    } catch (error) {
      return { error: (error as Error).message };
    }
  }

  const links = options.sql
    ? requestLinks({
        sql: options.sql,
        detailOf,
        run: (action, input) => ACTION_HANDLERS[action].run(input, deps),
        surelyNotDone: (message) => message === REFUSED || message === PAUSED,
      })
    : null;

  return {
    async customerSection(customerId, lang) {
      const l = lang;
      return html`<section><h2>${t(l, "Manage")}</h2><p><a class="button" href="/customers/${encodeURIComponent(customerId)}/manage">${t(l, "Open the customer's whole record and actions")}</a></p></section>`;
    },

    async handle(context: Context) {
      const { url, frame, session, lang } = context;
      const path = url.pathname;
      const method = context.request.method;
      const role = session.account.role;
      const actor = session.account.username;

      if (method === "GET" && (path === "/numbers" || path === "/servers")) {
        await context.audit("view", path.slice(1));
        const checkins = await context.snapshot<CheckinExport>("checkins");
        if (path === "/servers")
          return respond(serversPage(frame, checkins.value?.servers ?? []));
        const lines = await context.snapshot<RelayLine[] | null>("relay-lines");
        const known = new Set(
          checkins.value
            ? customerRows(checkins.value, context.now).map(
                (row) => row.customerId,
              )
            : [],
        );
        return respond(
          numbersPage(
            frame,
            checkins.value?.numbers ?? [],
            pages.relayLinesSection(frame.lang, lines, {
              known,
              billedTo: true,
            }),
          ),
        );
      }

      const requested = await links?.(context);
      if (requested) return requested;

      const match = path.match(/^\/customers\/([^/]+)\/(manage|act)$/);
      if (!match) return null;
      let customerId = "";
      try {
        customerId = decodeURIComponent(match[1] as string);
      } catch {}
      if (!CUSTOMER_ID.test(customerId)) return null;
      const back = `/customers/${encodeURIComponent(customerId)}/manage`;

      if (match[2] === "manage" && method === "GET") {
        await context.audit("view", `customer:${customerId}:manage`);
        const detail = await detailOf(customerId, actor);
        const billing = await context.snapshot<BillingSnapshot | null>(
          "billing",
        );
        return respond(
          managePage(frame, customerId, detail, billing.value ?? null, {
            canManage: can(role, "manage"),
            blackark: options.blackark !== null,
            stripe: options.stripe !== null,
            prices: deps.prices,
            done: url.searchParams.get("done"),
            error: url.searchParams.get("error"),
          }),
        );
      }

      if (match[2] === "act" && method === "POST") {
        const form = context.form ?? new URLSearchParams();
        const id = form.get("action") ?? "";
        const handler = ACTION_HANDLERS[id as keyof typeof ACTION_HANDLERS];
        // The CSRF token is checked by the board before any extension; the role here.
        if (!can(role, "manage") || !handler) {
          await context.audit(
            `manage.${id}`,
            `customer:${customerId}`,
            "refused",
            "role",
          );
          return context.refuse();
        }
        if (handler.danger && form.get("sure") !== "yes") {
          return redirect(
            `${back}?error=${encodeURIComponent(t(lang, "Tick that you are sure first."))}`,
          );
        }
        const target = text(form, "target");
        const detail = await detailOf(customerId, actor);
        if ("error" in detail) {
          return redirect(`${back}?error=${encodeURIComponent(detail.error)}`);
        }
        if (!targetOf(handler, detail, target)) {
          await context.audit(
            `manage.${id}`,
            `customer:${customerId}`,
            "refused",
            `not theirs: ${target}`,
          );
          return redirect(
            `${back}?error=${encodeURIComponent(t(lang, "That is not this customer's."))}`,
          );
        }
        // "Extend" only ever makes a licence longer: a wrong date would cut a customer off early.
        const ends = detail.licences.find(
          (one) => one.subscriptionId === target,
        )?.periodEnd;
        const until = dayEnd(text(form, "until"));
        if (
          id === "blackark.licence.extend" &&
          ends &&
          until &&
          Date.parse(until) <= Date.parse(ends)
        ) {
          return redirect(
            `${back}?error=${encodeURIComponent(t(lang, "The licence already runs to that day or longer."))}`,
          );
        }
        // Every form carries a one-time token, so the same form sent twice (a double click, a reload) is
        // one request: pressed twice, "Issue a licence" gave two licences.
        const once = text(form, "once");
        if (!/^[0-9a-f]{32}$/.test(once)) {
          return redirect(
            `${back}?error=${encodeURIComponent(t(lang, "This form is old: open the page again."))}`,
          );
        }
        // Taken once: the same form sent again (a double click, a reload, an old tab days later) is
        // refused here, before anything is asked or logged (Security Engineer re-check, 5 Dec).
        if (options.sql) {
          await options.sql.run(
            "DELETE FROM manage_forms WHERE at < ?",
            context.now - 7 * 86_400_000,
          );
          const taken = await options.sql.run(
            "INSERT OR IGNORE INTO manage_forms (once, at) VALUES (?, ?)",
            once,
            context.now,
          );
          if (taken.changes === 0) {
            await context.audit(
              `manage.${id}`,
              handler.on === "customer"
                ? `customer:${customerId}`
                : `${handler.on}:${target}`,
              "refused",
              "form already sent",
            );
            return redirect(
              `${back}?error=${encodeURIComponent(t(lang, "This form was already sent. Open the page again to do it once more."))}`,
            );
          }
        }
        let result: Result;
        if (handler.on === "stripe") {
          // A Stripe change is logged here and at blackark.uk before Stripe is asked, and the form's
          // token makes Stripe's idempotency key (Security Engineer, 5 Dec 2026).
          const log = (stage: "asked" | "ok" | "refused", said: string) =>
            deps.blackark({
              action: "stripe.log",
              actor,
              customerId,
              subscriptionId: target,
              stripeAction: id,
              stage,
              result: said.slice(0, 300),
            });
          await context.audit(
            `manage.${id}.asked`,
            `stripe:${target}`,
            "ok",
            "asked Stripe",
          );
          const asked = await log("asked", "").catch(
            (error: Error) => ({ ok: false, error: error.message }) as const,
          );
          if (asked.ok !== true) {
            result = {
              ok: false,
              error: `blackark.uk did not log it, so Stripe was not asked: ${String(asked.error ?? "")}`,
            };
          } else {
            const keyed: Deps = {
              ...deps,
              stripe: (method, path, body) =>
                deps.stripe(
                  method,
                  path,
                  body,
                  createHash("sha256")
                    .update(`${once}|${id}|${target}|${method}|${path}`)
                    .digest("hex")
                    .slice(0, 32),
                ),
            };
            try {
              result = await handler.run(
                { form, customerId, target, actor },
                keyed,
              );
            } catch (error) {
              result = { ok: false, error: (error as Error).message };
            }
            const logged = await log(
              result.ok ? "ok" : "refused",
              result.ok ? result.message : result.error,
            ).catch(
              (error: Error) => ({ ok: false, error: error.message }) as const,
            );
            if (logged.ok !== true)
              await context.audit(
                `manage.${id}.outcome`,
                `stripe:${target}`,
                "refused",
                `blackark.uk did not log the outcome: ${String(logged.error ?? "")}`.slice(
                  0,
                  300,
                ),
              );
          }
        } else {
          try {
            result = await handler.run(
              { form, customerId, target, actor },
              deps,
            );
          } catch (error) {
            result = { ok: false, error: (error as Error).message };
          }
        }
        await context.audit(
          `manage.${id}`,
          handler.on === "customer"
            ? `customer:${customerId}`
            : `${handler.on}:${target}`,
          result.ok ? "ok" : "refused",
          (result.ok ? result.message : result.error).slice(0, 300),
        );
        return redirect(
          `${back}?${result.ok ? "done" : "error"}=${encodeURIComponent(result.ok ? result.message : result.error)}`,
        );
      }
      return null;
    },
  };
}

// ---- pages --------------------------------------------------------------------------------------

function field(
  l: Lang,
  one: NonNullable<Handler["fields"]>[number],
  prices: Record<string, string>,
): Html {
  if (one.type === "select")
    return html`<label>${t(l, one.label)} <select name="${one.name}">${(one.options ?? []).map((value) => html`<option value="${value}">${value}</option>`)}</select></label> `;
  if (one.type === "price")
    return html`<label>${t(l, one.label)} <select name="${one.name}">${Object.entries(prices).map(([id, name]) => html`<option value="${id}">${name}</option>`)}</select></label> `;
  if (one.type === "checkbox")
    return html`<label><input type="checkbox" name="${one.name}" value="1"> ${t(l, one.label)}</label> `;
  return html`<label>${t(l, one.label)} <input name="${one.name}" type="${one.type === "password" ? "password" : one.type === "date" ? "date" : one.type === "number" ? "number" : "text"}" autocomplete="off"></label> `;
}

function actionForm(
  frame: pages.Frame,
  customerId: string,
  id: keyof typeof ACTION_HANDLERS,
  target: string,
  prices: Record<string, string>,
): Html {
  const l = frame.lang;
  const handler = ACTION_HANDLERS[id];
  return html`<form method="post" action="/customers/${encodeURIComponent(customerId)}/act" class="inline">
<input type="hidden" name="csrf" value="${frame.csrf ?? ""}">
<input type="hidden" name="action" value="${id}">
<input type="hidden" name="target" value="${target}">
<input type="hidden" name="once" value="${randomBytes(16).toString("hex")}">
${(handler.fields ?? []).map((one) => field(l, one, prices))}
${handler.danger ? html`<label><input type="checkbox" name="sure" value="yes"> ${t(l, "I am sure")}</label> ` : ""}
<button class="${handler.danger ? "ghost danger" : "ghost"}">${t(l, handler.label)}</button>
</form>`;
}

function managePage(
  frame: pages.Frame,
  customerId: string,
  detail: CustomerDetail | { error: string },
  billing: BillingSnapshot | null,
  view: {
    canManage: boolean;
    blackark: boolean;
    stripe: boolean;
    prices: Record<string, string>;
    done: string | null;
    error: string | null;
  },
): string {
  const l = frame.lang;
  const act = (id: keyof typeof ACTION_HANDLERS, target = ""): Html =>
    view.canManage && (id.startsWith("stripe.") ? view.stripe : view.blackark)
      ? actionForm(frame, customerId, id, target, view.prices)
      : html``;
  const stripeState = (subscription: string): Html => {
    const one = billing?.subscriptions.find((s) => s.id === subscription);
    if (!one) return html``;
    return html` <span class="tag">${t(l, "Stripe")}: ${one.status}${one.cancelAtPeriodEnd ? html` · ${t(l, "ends")} ${one.currentPeriodEnd ? when(l, one.currentPeriodEnd) : ""}` : ""}</span>`;
  };
  const stripeActions = (subscription: string): Html =>
    /^sub_/.test(subscription)
      ? html`${stripeState(subscription)}<div class="actions">${(
          [
            "stripe.cancel",
            "stripe.resume",
            "stripe.cancel_now",
            "stripe.pause",
            "stripe.unpause",
            "stripe.seats",
            "stripe.price",
            "stripe.retry",
            "stripe.refund",
          ] as const
        ).map((id) => act(id, subscription))}</div>`
      : html``;

  const notices = html`${view.done ? html`<p class="ok" role="status">${view.done}</p>` : ""}${view.error ? html`<p class="error" role="alert">${view.error}</p>` : ""}${!view.blackark ? html`<p class="warn">${t(l, "blackark.uk is not connected for changes: set BOARD_SECRET.")}</p>` : ""}${!view.stripe ? html`<p class="warn">${t(l, "Stripe is not connected for changes: set STRIPE_WRITE_KEY.")}</p>` : ""}`;

  if ("error" in detail) {
    return pages.layout(
      frame,
      customerId,
      html`<h1>${customerId}</h1>${notices}<p class="error">${t(l, "blackark.uk could not be read")}: ${detail.error}</p>`,
    );
  }

  const licences = html`<h2>${t(l, "Licences and subscriptions")}</h2>
<div class="wrap"><table><thead><tr><th>${t(l, "Plan")}</th><th>${t(l, "Status")}</th><th>${t(l, "Until")}</th><th></th></tr></thead><tbody>
${detail.licences.length === 0 ? html`<tr><td colspan="4" class="muted">${t(l, "None")}</td></tr>` : ""}
${detail.licences.map(
  (
    one,
  ) => html`<tr><td>${one.plan ?? "?"}${one.maxAgents ? ` ${one.maxAgents}` : ""} · ${one.seats ?? 1} ${t(l, "people")}${one.addons.length ? ` + ${one.addons.join(", ")}` : ""}<br><small class="muted">${one.subscriptionId}</small></td>
<td>${one.status}${one.held === 1 ? html` <span class="tag warn">${t(l, "held")}</span>` : ""}${one.keySigned ? "" : html` <span class="tag warn">${t(l, "no key")}</span>`}</td>
<td>${one.periodEnd ? when(l, one.periodEnd) : "–"}</td>
<td><div class="actions">${one.held === 1 ? html`${act("blackark.licence.release", one.subscriptionId)}${act("blackark.licence.refuse", one.subscriptionId)}` : ""}${one.status === "active" ? html`${act("blackark.licence.extend", one.subscriptionId)}${act("blackark.licence.cancel", one.subscriptionId)}` : ""}</div>${stripeActions(one.subscriptionId)}</td></tr>`,
)}
</tbody></table></div>
<div class="actions">${act("blackark.licence.issue")}</div>`;

  const phone = html`<h2>${t(l, "Phone")}</h2>
<p>${detail.phone ? html`${t(l, "Balance")}: ${money(l, detail.phone.balanceMils)} (${detail.phone.state}) · ${t(l, "Automatic top-up")}: ${detail.phone.autoTopup ? t(l, "on") : t(l, "off")}` : t(l, "No phone balance.")}</p>
${detail.phone?.month ? html`<p>${t(l, "Calls this month")}: ${detail.phone.month.minutes} min · ${money(l, detail.phone.month.mils)}</p>` : ""}
${detail.phone?.autoTopupFailedAt ? html`<p><span class="tag warn">${t(l, "Automatic top-up last failed")}</span> ${when(l, detail.phone.autoTopupFailedAt)} · ${detail.phone.autoTopupFailure ?? ""}</p>` : ""}
<div class="actions">${act("blackark.phone.credit")}${detail.phone ? act("blackark.phone.autotopup") : ""}${detail.phone ? act("blackark.phone.contact") : ""}</div>
${detail.ledger.length ? html`<details><summary>${t(l, "Last entries")}</summary><ul>${detail.ledger.map((one) => html`<li>${when(l, one.at)} · ${one.kind} · ${one.minutes} min · ${money(l, one.mils)}</li>`)}</ul></details>` : ""}
${
  detail.phoneAddon
    ? html`<h3>${t(l, "Phone answering add-on")}</h3>
<p>${t(l, "Bought in the app")}: ${detail.phoneAddon.startedAt ? when(l, detail.phoneAddon.startedAt) : "–"} · ${t(l, detail.phoneAddon.mode === "item" ? "on the licence subscription" : "on its own subscription")} · ${detail.phoneAddon.status}${detail.phoneAddon.status === "failed" ? html` <span class="tag warn">${t(l, "paid, not added: add it by hand")}</span>` : ""}${detail.phoneAddon.subscriptionId ? html`<br><small class="muted">${detail.phoneAddon.subscriptionId}</small>` : ""}</p>
${detail.phoneAddon.mode === "subscription" && detail.phoneAddon.subscriptionId ? stripeActions(detail.phoneAddon.subscriptionId) : ""}`
    : ""
}
<h3>${t(l, "Numbers")}</h3>
<div class="wrap"><table><thead><tr><th>${t(l, "Number")}</th><th>${t(l, "Status")}</th><th>${t(l, "Paid until")}</th><th></th></tr></thead><tbody>
${detail.numbers.length === 0 ? html`<tr><td colspan="4" class="muted">${t(l, "None")}</td></tr>` : ""}
${detail.numbers.map(
  (
    one,
  ) => html`<tr><td>${one.number ?? "–"}<br><small class="muted">${one.subscriptionId}</small></td>
<td>${one.status}${one.status === "setting_up" ? html` <span class="tag warn">${t(l, "needs setting up")}</span>` : ""}${one.status === "cancelled" && one.number ? html` <span class="tag warn">${t(l, "remove its line at the relay")}</span>` : ""}${one.bound ? html` <span class="tag">${t(l, "taken by a computer")}</span>` : ""}</td>
<td>${one.paidUntil ? when(l, one.paidUntil) : "–"}</td>
<td><div class="actions">${one.status !== "cancelled" ? act("blackark.number.attach", one.subscriptionId) : ""}${one.status === "ready" && one.bound ? act("blackark.number.free", one.subscriptionId) : ""}${one.status === "cancelled" && one.number ? act("blackark.number.relay_removed", one.subscriptionId) : ""}</div>${stripeActions(one.subscriptionId)}</td></tr>`,
)}
</tbody></table></div>`;

  const servers = html`<h2>${t(l, "Ark Private Server")}</h2>
<div class="wrap"><table><thead><tr><th>${t(l, "Tier")}</th><th>${t(l, "Status")}</th><th>${t(l, "Server")}</th><th></th></tr></thead><tbody>
${detail.servers.length === 0 ? html`<tr><td colspan="4" class="muted">${t(l, "None")}</td></tr>` : ""}
${detail.servers.map(
  (
    one,
  ) => html`<tr><td>${one.tier}<br><small class="muted">${one.subscriptionId}</small></td><td>${one.status}</td><td>${one.baseUrl ? `${one.baseUrl} · ${one.model ?? ""}` : "–"}</td>
<td><div class="actions">${one.status !== "cancelled" ? act("blackark.server.attach", one.subscriptionId) : ""}${one.status === "ready" ? act("blackark.server.stop", one.subscriptionId) : ""}</div>${stripeActions(one.subscriptionId)}</td></tr>`,
)}
</tbody></table></div>`;

  const team = html`<h2>${t(l, "Team and support")}</h2>
<p>${t(l, "Sub-profiles paid")}: ${detail.subprofiles.paid} (${detail.subprofiles.status}) · ${t(l, "free now")}: ${detail.subprofiles.free}${detail.subprofiles.freeSetHere ? html` (${t(l, "until")} ${detail.subprofiles.freeSetHere.until ? when(l, detail.subprofiles.freeSetHere.until) : ""})` : ""}</p>
<p>${t(l, "Bound to computer")}: ${detail.boundInstall ? detail.boundInstall.installId : t(l, "none")}</p>
<div class="actions">${act("blackark.subprofiles.free")}${detail.boundInstall ? act("blackark.team.unbind") : ""}</div>
${detail.subprofiles.subscriptionId ? stripeActions(detail.subprofiles.subscriptionId) : ""}
${detail.support.map((one) => html`<p>${t(l, "24/7 support")}: ${one.status} · ${t(l, "Paid until")} ${one.paidUntil ? when(l, one.paidUntil) : "–"}</p>${stripeActions(one.subscriptionId)}`)}
${(detail.training ?? []).filter((one) => one.status !== "ended").length > 1 ? html`<p><span class="tag warn">${t(l, "Two trainings are being paid at once: cancel one and refund it.")}</span></p>` : ""}
${(detail.training ?? []).map((one) => html`<p>${t(l, "Training")}: ${t(l, "Digital employees")} ${one.agents} · ${one.status} · ${t(l, "Paid until")} ${one.paidUntil ? when(l, one.paidUntil) : "–"} · <a href="/training/${one.subscriptionId}">${t(l, "Open")}</a></p>${one.status === "ended" ? act("stripe.refund", one.subscriptionId) : stripeActions(one.subscriptionId)}`)}
${detail.trials.length ? html`<h3>${t(l, "Self-serve trials")}</h3><ul>${detail.trials.map((one) => html`<li>${one.installId} · ${one.until ? when(l, one.until) : ""}</li>`)}</ul>` : ""}`;

  return pages.layout(
    frame,
    customerId,
    html`<h1>${customerId}</h1>
<p><a href="/customers/${encodeURIComponent(customerId)}">${t(l, "Back to the customer")}</a></p>
${notices}
${view.canManage ? "" : html`<p class="muted">${t(l, "Only an owner or an admin can take these actions.")}</p>`}
${licences}${phone}${servers}${team}`,
  );
}

function numbersPage(
  frame: pages.Frame,
  numbers: NonNullable<CheckinExport["numbers"]>,
  relayLines: Html,
): string {
  const l = frame.lang;
  return pages.layout(
    frame,
    t(l, "Phone numbers"),
    html`<h1>${t(l, "Phone numbers")}</h1>
<div class="wrap"><table><thead><tr><th>${t(l, "Customer")}</th><th>${t(l, "Number")}</th><th>${t(l, "Status")}</th><th>${t(l, "Ordered")}</th><th>${t(l, "Paid until")}</th></tr></thead><tbody>
${numbers.length === 0 ? html`<tr><td colspan="5" class="muted">${t(l, "None")}</td></tr>` : ""}
${numbers.map(
  (
    one,
  ) => html`<tr><td><a href="/customers/${encodeURIComponent(one.customerId)}/manage">${one.customerId}</a></td><td>${one.number ?? "–"}</td>
<td>${one.status}${one.status === "setting_up" ? html` <span class="tag warn">${t(l, "needs setting up")}</span>` : ""}${one.status === "cancelled" && one.number ? html` <span class="tag warn">${t(l, "remove its line at the relay")}</span>` : ""}</td>
<td>${one.orderedAt ? when(l, one.orderedAt) : "–"}</td><td>${one.paidUntil ? when(l, one.paidUntil) : "–"}</td></tr>`,
)}
</tbody></table></div>
${relayLines}`,
  );
}

function serversPage(
  frame: pages.Frame,
  servers: NonNullable<CheckinExport["servers"]>,
): string {
  const l = frame.lang;
  return pages.layout(
    frame,
    t(l, "Private servers"),
    html`<h1>${t(l, "Private servers")}</h1>
<div class="wrap"><table><thead><tr><th>${t(l, "Customer")}</th><th>${t(l, "Tier")}</th><th>${t(l, "Status")}</th><th>${t(l, "Ordered")}</th><th>${t(l, "Paid until")}</th></tr></thead><tbody>
${servers.length === 0 ? html`<tr><td colspan="5" class="muted">${t(l, "None")}</td></tr>` : ""}
${servers.map(
  (
    one,
  ) => html`<tr><td><a href="/customers/${encodeURIComponent(one.customerId)}/manage">${one.customerId}</a></td><td>${one.tier}</td>
<td>${one.status}${one.status === "setting_up" ? html` <span class="tag warn">${t(l, "needs setting up")}</span>` : ""}</td>
<td>${one.orderedAt ? when(l, one.orderedAt) : "–"}</td><td>${one.paidUntil ? when(l, one.paidUntil) : "–"}</td></tr>`,
)}
</tbody></table></div>`,
  );
}
