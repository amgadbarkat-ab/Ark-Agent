/**
 * Every page and every action the Control Board has (Amgad, 4 Dec 2026: "see and manage each and
 * every function and customer"). `coverage.ts` may name only these, and `coverage.test.ts` checks
 * that each page is routed and each action has a handler, so the list cannot claim what the board
 * does not do.
 */

/** A page, by the path the board serves it at. */
export const PAGES = {
  overview: "/",
  customers: "/customers",
  customer: "/customers/",
  billing: "/billing",
  services: "/services",
  numbers: "/numbers",
  servers: "/servers",
  cases: "/cases",
  livechat: "/livechat",
  training: "/training",
  audit: "/audit",
  accounts: "/accounts",
  keys: "/keys",
  requests: "/requests",
} as const;

export type PageId = keyof typeof PAGES;

/**
 * An action an owner or admin takes from a customer's page or a list. `blackark.*` actions are done
 * by blackark.uk (checkin/board/), `stripe.*` by Stripe with the board's own key, `cases.*` by the
 * board itself.
 */
export const ACTIONS = [
  // Licences (blackark.uk signs the key; the app fetches it on its next renewal).
  "blackark.licence.issue",
  "blackark.licence.extend",
  "blackark.licence.cancel",
  "blackark.licence.release",
  "blackark.licence.refuse",
  // The prepaid phone balance.
  "blackark.phone.credit",
  "blackark.phone.autotopup",
  "blackark.phone.contact",
  // More phone numbers.
  "blackark.number.attach",
  "blackark.number.free",
  "blackark.number.relay_removed",
  // Ark Private Server.
  "blackark.server.attach",
  "blackark.server.stop",
  // The team: sub-profiles.
  "blackark.team.unbind",
  "blackark.subprofiles.free",
  // Stripe subscriptions and payments.
  "stripe.cancel",
  "stripe.cancel_now",
  "stripe.resume",
  "stripe.pause",
  "stripe.unpause",
  "stripe.seats",
  "stripe.price",
  "stripe.retry",
  "stripe.refund",
  // Support cases (already on the board before 4 Dec).
  "cases.write",
  // "Train your agents": the stage, the package's download and its deletion (training.ts).
  "training.write",
] as const;

export type ActionId = (typeof ACTIONS)[number];
