/**
 * What the Control Board shows and manages, for everything BlackArk sells or keeps (Amgad, 4 Dec
 * 2026: every release and every new feature is reflected on the board, in the same PR).
 *
 * `coverage.test.ts` reads blackark.uk's code and the app's plans and add-ons, and fails when one of
 * them has no entry here, or when an entry names a page or an action the board does not have. A new
 * table, order kind, endpoint, plan or add-on therefore cannot reach `main` without its place on the
 * board. Machinery that holds no customer's record (rate limits, nonces, outboxes) is `internal`,
 * with the reason.
 */
import type { ActionId, PageId } from "./capabilities";

export type Covered =
  | { page: PageId; manage: readonly ActionId[]; note?: string }
  | { internal: string };

/** blackark.uk's tables (CREATE TABLE in infra/blackark-checkin/checkin). */
export const TABLES: Record<string, Covered> = {
  installs: {
    page: "customer",
    manage: [],
    note: "Check-ins, sent by each install; nothing to change here.",
  },
  licences_seen: {
    page: "customer",
    manage: [],
    note: "Licence keys and activation codes that proved a check-in: what each grants and until when, so keys signed outside Stripe show too. Read-only: a key signed by hand is changed by signing a new one.",
  },
  licenses: {
    page: "customer",
    manage: [
      "blackark.licence.issue",
      "blackark.licence.extend",
      "blackark.licence.cancel",
      "blackark.licence.release",
      "blackark.licence.refuse",
      "stripe.cancel",
      "stripe.cancel_now",
      "stripe.resume",
      "stripe.pause",
      "stripe.unpause",
      "stripe.seats",
      "stripe.price",
      "stripe.retry",
      "stripe.refund",
    ],
  },
  licenses_issued: {
    internal: "Every key ever signed, so renew/ can recognise an older one.",
  },
  phone_accounts: {
    page: "customer",
    manage: [
      "blackark.phone.credit",
      "blackark.phone.autotopup",
      "blackark.phone.contact",
    ],
  },
  phone_ledger: {
    page: "customer",
    manage: ["blackark.phone.credit"],
    note: "Append-only; a correction is a credit or debit with a note. Landline and mobile rows are forwarded legs and, from v0.1.72, outgoing calls.",
  },
  phone_numbers: {
    page: "numbers",
    manage: [
      "blackark.number.attach",
      "blackark.number.free",
      "blackark.number.relay_removed",
      "stripe.cancel",
      "stripe.cancel_now",
    ],
  },
  private_servers: {
    page: "servers",
    manage: [
      "blackark.server.attach",
      "blackark.server.stop",
      "stripe.cancel",
      "stripe.cancel_now",
    ],
  },
  training_orders: {
    page: "training",
    manage: [
      "training.write",
      "stripe.cancel",
      "stripe.cancel_now",
      "stripe.resume",
      "stripe.refund",
    ],
    note: '"Train your agents": the order, its payment, its stage and its package. blackark.uk tells the board of each change; the package itself is only on the board, in its private bucket.',
  },
  support_plans: {
    page: "customer",
    manage: ["stripe.cancel", "stripe.cancel_now", "stripe.resume"],
  },
  subprofile_plans: {
    page: "customer",
    manage: ["stripe.seats", "blackark.subprofiles.free", "stripe.cancel"],
  },
  phone_addons: {
    page: "customer",
    manage: [
      "stripe.cancel",
      "stripe.cancel_now",
      "stripe.resume",
      "blackark.phone.credit",
      "blackark.licence.issue",
    ],
    note: "The phone add-on bought in the app (15 Dec 2026): on the customer's page and its manage page, with its order and case.",
  },
  team_bindings: { page: "customer", manage: ["blackark.team.unbind"] },
  team_changes: {
    internal: "The team endpoint's own record of changes it sent to Stripe.",
  },
  team_digests: {
    internal: "Hashes of the last roster each install sent, to skip repeats.",
  },
  selfserve_trials: {
    page: "customer",
    manage: ["blackark.licence.issue"],
    note: "A self-serve trial code lives on the install and ends by itself; a licence replaces it.",
  },
  selfserve_pending: {
    internal: "Emailed codes waiting to be typed, for 15 minutes.",
  },
  password_mails: {
    page: "services",
    manage: [],
    note: "The emails with a code for a new password sent in the last 24 hours, in all and by customer, with the day's limit and the part of it kept for paying customers. Read-only: the limits are blackark.uk's own.",
  },
  mail_failures: {
    page: "services",
    manage: [],
    note: "blackark.uk's own emails that were not sent, had no clear answer, were refused for their address, or were over the most it may send, in the last 24 hours: a warning here and on the overview. Counts only, never whom they were for. Read-only: the settings are the check-in service's own.",
  },
  mail_sends: {
    internal:
      "When each email was handed to Microsoft in the last day, for the most blackark.uk may send. When that is reached, the board warns (mail_failures).",
  },
  support_requests: { page: "cases", manage: ["cases.write"] },
  support_unverified: { page: "cases", manage: ["cases.write"] },
  support_reply_reads: {
    internal: "When the app last fetched replies to a request.",
  },
  board_outbox: {
    internal: "Requests and orders waiting to reach this board.",
  },
  audit_copy: { internal: "The off-site copy of this board's audit log." },
  audit_copy_nonces: { internal: "Replay protection for the audit copy." },
  export_nonces: { internal: "Replay protection for the export." },
  board_nonces: { internal: "Replay protection for this board's actions." },
  board_actions: {
    page: "audit",
    manage: [],
    note: "blackark.uk's own log of every action this board took there.",
  },
  subprofile_free: {
    page: "customer",
    manage: ["blackark.subprofiles.free"],
  },
  login_failures: { internal: "Rate limit on the admin page's sign-in." },
  renew_requests: { internal: "Rate limit on renew/." },
  request_log: { internal: "Rate limits by install and by address." },
  servers_requests: { internal: "Rate limit on servers/." },
  team_requests: { internal: "Rate limit on team/." },
  team_asked: {
    internal:
      "The last number of sub-profiles each app asked for, so a smaller one never raises what is bought (SE M1).",
  },
  priority_requests: { internal: "Rate limit on support/priority/." },
  mail_nonces: {
    internal: "Replay protection and the hourly limit on mail/.",
  },
  maintenance: {
    internal: "When the one-week deletion after a service ends last ran.",
  },
  stripe_events: { internal: "Stripe events already handled, by id." },
  admin_sessions: {
    internal:
      "Sign-ins to the old staff page, whose work this board does (the Worker only).",
  },
  stripe_events_open: {
    internal:
      "Stripe events whose handling has started and not finished (the Worker only).",
  },
  topup_open: {
    internal:
      "Automatic top-ups started with no invoice at Stripe yet (the Worker only).",
  },
  meter_events: {
    internal: "Phone minutes waiting to be sent to Stripe's meters.",
  },
  signer_grants: {
    internal:
      "Each install's latest confirmation and add-on grant from the licence signer, re-sent for an hour (5 minutes for a grant) so renew/ does not ask the signer every few minutes.",
  },
};

/** The kinds of order the buy page opens (`'kind' => '…'` in its checkouts). */
export const ORDER_KINDS: Record<string, Covered> = {
  phone_addon: TABLES.phone_addons as Covered,
  phone_number: TABLES.phone_numbers as Covered,
  phone_topup: { page: "customer", manage: ["blackark.phone.credit"] },
  private_server: TABLES.private_servers as Covered,
  subprofiles: TABLES.subprofile_plans as Covered,
  support_247: TABLES.support_plans as Covered,
  training: TABLES.training_orders as Covered,
};

/**
 * The prices the buy page sells (`stripe_buy` in config.sample.php), monthly and annual. The annual
 * plan at 20% off (Amgad, 1 Dec 2026, #192) has no refunds and runs to the end of the paid year: the
 * board refuses a refund on it and cancels it only at the period's end (manage.ts). Each subscription's
 * period (month or year) shows on the customer's page, from Stripe.
 */
const LICENCE_PRICE: Covered = {
  page: "customer",
  manage: ["stripe.price", "stripe.seats", "stripe.cancel", "stripe.refund"],
};
const ANNUAL_PRICE: Covered = {
  page: "customer",
  manage: ["stripe.price", "stripe.seats", "stripe.cancel"],
  note: "Annual: no refund, cancelled only at the end of the paid year.",
};
export const PRICES: Record<string, Covered> = {
  agent: LICENCE_PRICE,
  tiers: LICENCE_PRICE,
  phone: { page: "customer", manage: ["stripe.cancel", "stripe.refund"] },
  block: { page: "customer", manage: ["blackark.phone.credit"] },
  number: TABLES.phone_numbers as Covered,
  training: TABLES.training_orders as Covered,
  agent_annual: ANNUAL_PRICE,
  tiers_annual: ANNUAL_PRICE,
  phone_annual: {
    page: "customer",
    manage: ["stripe.cancel"],
    note: "On an annual subscription: no refund.",
  },
};

/** blackark.uk's endpoints (the folders of infra/blackark-checkin/checkin). */
export const ENDPOINTS: Record<string, Covered> = {
  admin: {
    internal: "blackark.uk's own staff page; the board does all it does.",
  },
  "audit-copy": { internal: "Receives this board's audit copy." },
  board: { internal: "This board's actions at blackark.uk." },
  buy: {
    page: "billing",
    manage: ["stripe.price", "stripe.seats", "stripe.cancel"],
    note: "Plans, top-ups, numbers, servers, 24/7 support, and the phone add-on bought in the app (?addphone=1, shown on the customer's page).",
  },
  export: { internal: "This board's source." },
  key: { internal: "The buyer's key page, right after paying." },
  mail: {
    internal:
      "Sends the check-in Worker's emails (trial codes, low balance) from one.com.",
  },
  password: {
    page: "services",
    manage: [],
    note: "Emails a person the code to set a new password (v0.1.80): how many a day is shown. The code is made and checked on the customer's own computer.",
  },
  phone: {
    page: "numbers",
    manage: ["blackark.phone.credit", "blackark.number.attach"],
    note: "The relay's balance and charges, and phone/numbers/ for the app. From v0.1.72 the charges include outgoing calls, as landline or mobile minutes in phone_ledger like a forwarded leg.",
  },
  renew: {
    page: "customer",
    manage: ["blackark.licence.extend", "blackark.licence.cancel"],
  },
  training: TABLES.training_orders as Covered,
  servers: {
    page: "servers",
    manage: ["blackark.server.attach", "blackark.server.stop"],
  },
  stripe: { internal: "Stripe's webhook." },
  support: {
    page: "cases",
    manage: ["cases.write"],
    note: "support/chat/ is the app's live chat, on the Live chat page: read, close, turn into a case. The support bot answers; only customers with 24/7 support have it.",
  },
  team: {
    page: "customer",
    manage: ["blackark.team.unbind", "blackark.subprofiles.free"],
  },
  trial: {
    page: "customer",
    manage: ["blackark.licence.issue"],
    note: "Self-serve trials.",
  },
};

/** Plans the app sells (shared/plans.ts, purchasable). */
export const PLANS: Record<string, Covered> = {
  agent: {
    page: "customer",
    manage: [
      "blackark.licence.issue",
      "blackark.licence.extend",
      "stripe.price",
      "stripe.cancel",
    ],
  },
  team: {
    page: "customer",
    manage: [
      "blackark.licence.issue",
      "blackark.licence.extend",
      "stripe.price",
      "stripe.seats",
      "stripe.cancel",
    ],
  },
  enterprise: {
    page: "customer",
    manage: [
      "blackark.licence.issue",
      "blackark.licence.extend",
      "stripe.cancel",
    ],
  },
};

/**
 * The carriers the phone relay can put a line on (infra/phone-relay/core.ts, PROVIDERS; #109). Each
 * line and its carrier are read from the relay's GET /board/lines and shown on the Phone numbers page,
 * and on the customer's page when the line is billed to them. A carrier is changed only with the
 * relay's CLI (`cli.ts provider-line`), which the relay refuses during a live call, so the board
 * only shows it.
 */
const PHONE_LINE: Covered = {
  page: "numbers",
  manage: [],
  note: "Every line on this carrier, its number, SIP domain, billed customer and whether a fallback is set; read-only, changed with the relay's CLI.",
};
export const PHONE_PROVIDERS: Record<string, Covered> = {
  twilio: PHONE_LINE,
  signalwire: PHONE_LINE,
  telnyx: PHONE_LINE,
  plivo: PHONE_LINE,
  vonage: PHONE_LINE,
};

/** Add-ons a licence or trial can carry (shared/trial.ts, TRIAL_ADDONS). */
export const ADDONS: Record<string, Covered> = {
  phone: {
    page: "customer",
    manage: [
      "blackark.licence.issue",
      "blackark.phone.credit",
      "blackark.phone.autotopup",
    ],
  },
};

/**
 * BlackArk's licence signer (Move 1, 17 Dec 2026; infra/licence-signer): its tables (its Durable
 * Object's SQLite) and its endpoints. Every licence it signs or refuses, with who asked for one
 * signed by hand, and each customer's confirmations and add-on grants of the last 24 hours, are on
 * the Services page and the customer's page (GET /board/signings, read-only, its own token), with
 * the count of active installs still on the old licence key. Nothing is managed there: a licence is
 * signed or changed with the customer's licence actions, which blackark.uk asks the signer for.
 */
const SIGNER_RECORD: Covered = {
  page: "services",
  manage: [
    "blackark.licence.issue",
    "blackark.licence.extend",
    "blackark.licence.release",
  ],
  note: "Every licence signed or refused (checked with Stripe, or by hand with who asked and why), and each customer's confirmations and add-on grants; on the Services page and the customer's page, with the count of active installs still on the old key.",
};
export const SIGNER_TABLES: Record<string, Covered> = {
  signings: SIGNER_RECORD,
  caller_nonces: {
    internal: "Replay protection for requests from blackark.uk's check-in.",
  },
  stripe_cache: {
    internal:
      "Stripe's answer on a subscription, kept 10 minutes for confirmations and add-on grants.",
  },
};
export const SIGNER_ENDPOINTS: Record<string, Covered> = {
  "POST /sign": SIGNER_RECORD,
  "GET /board/signings": {
    internal: "This board's source for the signer's record.",
  },
  "GET /health": {
    page: "services",
    manage: [],
    note: "Whether the signer can sign, and its public key; the Services page shows the record it answers with.",
  },
};

/**
 * This board's own addresses for other machines, and where what they do is seen and managed.
 * `assistant-routes.test.ts` reads them from the board's source and fails on one with no entry.
 */
export const BOARD_ENDPOINTS: Record<string, Covered> = {
  "/intake/app": { page: "cases", manage: ["cases.write"] },
  "/intake/replies": {
    internal: "Gives an install BlackArk's replies to its own cases.",
  },
  "/intake/order": {
    page: "customer",
    manage: ["stripe.cancel", "stripe.resume"],
    note: "Orders as blackark.uk tells of them: on the customer's page, each with its case.",
  },
  "/intake/team": { page: "customer", manage: ["blackark.team.unbind"] },
  "/intake/chat": { page: "livechat", manage: ["cases.write"] },
  "/intake/training": { page: "training", manage: ["training.write"] },
  "/operator/chats": {
    page: "livechat",
    manage: ["cases.write"],
    note: "The support bot reads and answers a live chat it was told of; staff take the chat over on the page.",
  },
  "/operator/status": {
    page: "keys",
    manage: [],
    note: "The board's numbers for a read-only key: an owner makes and ends the key on the page.",
  },
  "/operator/cases": {
    page: "keys",
    manage: ["cases.write"],
    note: "Customer Support's assistant reads and answers support cases, one at a time (v0.1.82). An owner makes and ends the key and switches it on and off on the Keys page, an administrator only off; what it wrote is marked as the assistant's on the case, and so is a customer who asks for a person.",
  },
};
