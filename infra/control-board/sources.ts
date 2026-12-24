/**
 * Where the board's data comes from. Each source is an interface with one real implementation and
 * a stand-in in the tests. The board holds none of this data itself: it asks, keeps the answer in
 * memory for a minute, and shows it.
 *
 *  - check-ins, licences and phone balances: blackark.uk/checkin/export/ (signed both ways);
 *  - the phone relay: its public GET /health, and its lines (GET /board/lines, with its read-only
 *    board token, once one is given);
 *  - the licence signer: its record of signings (GET /board/signings, with its read-only board
 *    token, once one is given);
 *  - GitHub issues and PRs: the REST API, only once a read-only token is given;
 *  - Stripe: an interface only, until a restricted read-only key is given.
 */
import { Buffer } from "node:buffer";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { BillingSource } from "./stripe";

export type InstallStatus = "trial" | "ended" | "paid";

export type Install = {
  customerId: string;
  installId: string;
  version: string;
  status: InstallStatus;
  daysLeft: number;
  endsAt: string | null;
  employees: number | null;
  verified: boolean;
  firstSeen: string;
  lastSeen: string;
  checkins: number;
  /** Counts from v0.1.49 (never a name): absent or null for older installs. */
  people?: number | null;
  activePeople7d?: number | null;
  conversations7d?: number | null;
  phoneLine?: boolean | null;
  os?: "windows" | "macos" | "linux" | null;
  /**
   * Which key signed the licence the install last proved itself with (17 Dec 2026): "old"
   * (blackark.uk's, from v0.1.46) or "new" (the licence signer's); null or absent: not a licence.
   */
  licenceKey?: "old" | "new" | null;
};

export type Licence = {
  customerId: string | null;
  plan: string | null;
  seats: number | null;
  addons: string[];
  status: string;
  periodEnd: string | null;
  validUntil: string | null;
  updatedAt: string;
};

/** A licence key or activation code seen at check-in (16 Dec 2026): what it grants, never the key. */
export type LicenceSeen = {
  customerId: string;
  /** "license": a licence key, often signed outside Stripe; "trial": a trial activation code. */
  kind: string;
  plan: string | null;
  seats: number | null;
  maxAgents: number | null;
  addons: string[];
  validUntil: string | null;
  firstSeen: string;
  lastSeen: string;
};

export type PhoneAccount = {
  customerId: string;
  balanceMils: number;
  state: "ok" | "low" | "empty";
  autoTopup: boolean;
  updatedAt: string;
};

export type LedgerEntry = {
  customerId: string;
  kind: string;
  minutes: number;
  mils: number;
  writtenOffMils: number;
  at: string;
};

export type CheckinExport = {
  v: 1;
  generatedAt: string;
  installs: Install[];
  licences: Licence[];
  /** Licence keys and activation codes that proved a check-in. Absent from older exports. */
  licencesSeen?: LicenceSeen[];
  phone: PhoneAccount[];
  ledger: LedgerEntry[];
  /** More phone numbers (4 Dec 2026): each order, never its token. Absent from older exports. */
  numbers?: {
    customerId: string;
    status: string;
    number: string | null;
    orderedAt: string | null;
    paidUntil: string | null;
  }[];
  /** Ark Private Server orders: each one, never its key. Absent from older exports. */
  servers?: {
    customerId: string;
    tier: string;
    status: string;
    orderedAt: string | null;
    paidUntil: string | null;
  }[];
  /**
   * The emails with a code for a new password sent in the last 24 hours (v0.1.80): counts only, and the
   * most blackark.uk sends in a day, with the part of it kept for customers who pay. Absent from older
   * exports.
   */
  passwordMails?: {
    sent: number;
    limit: number;
    keptForPaying?: number;
    customers: { customerId: string; sent: number }[];
  };
  /**
   * blackark.uk's own emails in the last 24 hours (v0.1.80) that were certainly not sent, those with no
   * clear answer, those refused for their address, and those not sent because the most it may send was
   * reached: counts, nothing about whom they were for. Absent from older exports.
   */
  mailFailures?: {
    notSent: number;
    unclear: number;
    address?: number;
    limit?: number;
  };
  /** Payment work begun over an hour ago and not finished (the check-in Worker only). */
  unfinished?: { stripeEvents: number; topups: number };
};

export interface CheckinSource {
  /** The whole export. Throws when the service cannot be reached or its answer is not signed. */
  load(): Promise<CheckinExport>;
}

export type Health = {
  /** True: up. False: down. Null: not connected yet (no key or token given). */
  up: boolean | null;
  detail: string;
  ms?: number;
};

export interface HealthSource {
  check(): Promise<Health>;
}

export type WorkItem = {
  number: number;
  title: string;
  kind: "issue" | "pr";
  state: "open" | "closed" | "merged";
  labels: string[];
  url: string;
  updatedAt: string;
};

export interface IssueSource {
  /** Null: not connected (no token yet). */
  list(): Promise<WorkItem[] | null>;
}

/**
 * A line on the phone relay, as its GET /board/lines answers (#109): never its token, its fallback
 * number, or the user part of its SIP address (what lets a call in).
 */
export type RelayLine = {
  name: string;
  number: string;
  /** The carrier: twilio, signalwire, telnyx, plivo or vonage (CARRIERS). */
  provider: string;
  /** Only the host part of the line's SIP address; null: the line takes no SIP calls. */
  sipDomain: string | null;
  /** The customer whose prepaid phone balance pays for the line; null: not billed. */
  billed: string | null;
  /** Whether a fallback number is set (not the number). */
  fallback: boolean;
};

export interface RelayLinesSource {
  /** Null: not connected (no address or token yet). Throws on any answer it cannot read. */
  list(): Promise<RelayLine[] | null>;
}

/**
 * How the board names each carrier, as the relay does (`infra/phone-relay/core.ts`, PROVIDER_NAMES;
 * `coverage.test.ts` checks the two agree).
 */
export const CARRIERS: Record<string, string> = {
  twilio: "Twilio",
  signalwire: "SignalWire",
  telnyx: "Telnyx",
  plivo: "Plivo",
  vonage: "Vonage",
};

/**
 * A licence the licence signer signed or refused (Move 1, 17 Dec 2026), as its GET /board/signings
 * answers: never the key, its signature or an install id.
 */
export type Signing = {
  at: string;
  /** "stripe": checked with Stripe; "admin": signed by hand with the admin token. */
  path: string;
  customer: string;
  subscription: string | null;
  plan: string | null;
  seats: number | null;
  maxAgents: number | null;
  addons: string[];
  validUntil: string | null;
  /** Who asked, for one signed by hand (e.g. "board:amgad"). */
  actor: string | null;
  reason: string | null;
  /** signed, refused, limited (over the rate limit), error (Stripe unreachable), pending. */
  outcome: string;
  why: string | null;
};

/** Confirmations and add-on grants for one customer in the last 24 hours. */
export type RoutineSignings = {
  customer: string;
  kind: string;
  signed: number;
  refused: number;
  lastAt: string;
};

export type SignerRecord = {
  publicKey: string | null;
  licences: Signing[];
  routine: RoutineSignings[];
};

export interface SignerSource {
  /** Null: not connected (no address or token yet). Throws on any answer it cannot read. */
  list(): Promise<SignerRecord | null>;
}

/** Stripe, read-only: stripe.ts. */
export type { BillingSource } from "./stripe";

export type Sources = {
  checkins: CheckinSource;
  /** The check-in service's own health is whether the export answers. */
  relay: HealthSource;
  /** Every line on the phone relay, with its carrier. */
  relayLines: RelayLinesSource;
  /** What the licence signer signed (Move 1). */
  signings: SignerSource;
  issues: IssueSource;
  billing: BillingSource;
};

// ---- Check-ins: blackark.uk/checkin/export/ ------------------------------------------------------

export function signExport(
  secret: string,
  time: string,
  nonce: string,
  body: string,
): string {
  return createHmac("sha256", secret)
    .update(`${time}.${nonce}.${body}`)
    .digest("hex");
}

function sameHex(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function checkinExport(options: {
  url: string;
  secret: string;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}): CheckinSource {
  const send = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  return {
    async load() {
      const body = JSON.stringify({ want: "export" });
      const time = String(Math.floor(now() / 1000));
      const nonce = randomBytes(18).toString("base64url");
      const response = await send(options.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-ark-time": time,
          "x-ark-nonce": nonce,
          "x-ark-signature": signExport(options.secret, time, nonce, body),
        },
        body,
        signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
      });
      if (!response.ok)
        throw new Error(`The check-in export answered ${response.status}.`);
      const text = await response.text();
      const answeredAt = response.headers.get("x-ark-time") ?? "";
      const signature = response.headers.get("x-ark-signature") ?? "";
      if (
        !/^\d{1,12}$/.test(answeredAt) ||
        Math.abs(Number(answeredAt) - now() / 1000) > 300 ||
        !sameHex(signExport(options.secret, answeredAt, nonce, text), signature)
      ) {
        throw new Error("The check-in export's answer is not signed for us.");
      }
      const data = JSON.parse(text) as CheckinExport;
      if (data.v !== 1 || !Array.isArray(data.installs))
        throw new Error("The check-in export's answer is not version 1.");
      return data;
    },
  };
}

// ---- The phone relay: GET /health --------------------------------------------------------------

export function relayHealth(options: {
  url: string;
  fetch?: typeof fetch;
  now?: () => number;
}): HealthSource {
  const send = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  return {
    async check() {
      const started = now();
      try {
        const response = await send(options.url, {
          signal: AbortSignal.timeout(5_000),
        });
        const text = (await response.text()).trim();
        const ms = now() - started;
        return response.ok && text === "ok"
          ? { up: true, detail: "ok", ms }
          : { up: false, detail: `HTTP ${response.status}`, ms };
      } catch (error) {
        return {
          up: false,
          detail: error instanceof Error ? error.name : "unreachable",
        };
      }
    },
  };
}

// ---- The phone relay's lines: GET /board/lines -------------------------------------------------

const shortText = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 200;
const orNull = (value: unknown): value is string | null =>
  value === null || shortText(value);

/** One line of the relay's answer, keeping only what the board shows; null if it is not a line. */
function relayLineOf(value: unknown): RelayLine | null {
  if (!value || typeof value !== "object") return null;
  const line = value as Record<string, unknown>;
  if (
    !shortText(line.name) ||
    !shortText(line.number) ||
    !shortText(line.provider) ||
    !orNull(line.sipDomain) ||
    !orNull(line.billed) ||
    typeof line.fallback !== "boolean"
  )
    return null;
  // Only ever the domain: were the relay to send a whole address, its user part is not kept.
  const domain = line.sipDomain?.split("@").pop() || null;
  return {
    name: line.name,
    number: line.number,
    provider: line.provider,
    sipDomain: domain,
    billed: line.billed,
    fallback: line.fallback,
  };
}

/**
 * The relay's lines, read with its board token (BOARD_TOKEN on the relay, RELAY_BOARD_TOKEN here),
 * which opens only this read-only list. Without the address or the token it is "not connected" and
 * sends nothing.
 */
export function relayLines(options: {
  url?: string;
  token?: string;
  fetch?: typeof fetch;
}): RelayLinesSource {
  const send = options.fetch ?? fetch;
  return {
    async list() {
      if (!options.url || !options.token) return null;
      // The token goes only to the relay over https, and never on to wherever a redirect points.
      if (!options.url.startsWith("https://"))
        throw new Error("RELAY_LINES_URL must be an https address.");
      const response = await send(options.url, {
        method: "GET",
        headers: { authorization: `Bearer ${options.token}` },
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok)
        throw new Error(`The relay's lines answered ${response.status}.`);
      let data: { v?: unknown; lines?: unknown };
      try {
        data = (await response.json()) as typeof data;
      } catch {
        throw new Error("The relay's lines are not JSON.");
      }
      if (data?.v !== 1 || !Array.isArray(data.lines))
        throw new Error("The relay's lines are not version 1.");
      const lines = data.lines.map(relayLineOf);
      if (lines.some((line) => line === null))
        throw new Error("The relay's lines hold a line the board cannot read.");
      return lines as RelayLine[];
    },
  };
}

// ---- The licence signer's record: GET /board/signings --------------------------------------------

const count = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;
const countOrNull = (value: unknown): value is number | null =>
  value === null || count(value);

function signingOf(value: unknown): Signing | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (
    !shortText(row.at) ||
    !shortText(row.path) ||
    !shortText(row.customer) ||
    !orNull(row.subscription) ||
    !orNull(row.plan) ||
    !countOrNull(row.seats) ||
    !countOrNull(row.maxAgents) ||
    !Array.isArray(row.addons) ||
    !row.addons.every(shortText) ||
    !orNull(row.validUntil) ||
    !orNull(row.actor) ||
    !orNull(row.reason) ||
    !shortText(row.outcome) ||
    !orNull(row.why)
  )
    return null;
  return {
    at: row.at,
    path: row.path,
    customer: row.customer,
    subscription: row.subscription,
    plan: row.plan,
    seats: row.seats,
    maxAgents: row.maxAgents,
    addons: row.addons as string[],
    validUntil: row.validUntil,
    actor: row.actor,
    reason: row.reason,
    outcome: row.outcome,
    why: row.why,
  };
}

function routineOf(value: unknown): RoutineSignings | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (
    !shortText(row.customer) ||
    !shortText(row.kind) ||
    !count(row.signed) ||
    !count(row.refused) ||
    !shortText(row.lastAt)
  )
    return null;
  return {
    customer: row.customer,
    kind: row.kind,
    signed: row.signed,
    refused: row.refused,
    lastAt: row.lastAt,
  };
}

/**
 * The signer's record, read with its board token (BOARD_TOKEN on the signer, SIGNER_BOARD_TOKEN
 * here), which opens only this read-only list: it can never sign. Without the address or the token
 * it is "not connected" and sends nothing.
 */
export function signerSignings(options: {
  url?: string;
  token?: string;
  fetch?: typeof fetch;
}): SignerSource {
  const send = options.fetch ?? fetch;
  return {
    async list() {
      if (!options.url || !options.token) return null;
      if (!options.url.startsWith("https://"))
        throw new Error("SIGNER_SIGNINGS_URL must be an https address.");
      const response = await send(options.url, {
        method: "GET",
        headers: { authorization: `Bearer ${options.token}` },
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok)
        throw new Error(`The licence signer answered ${response.status}.`);
      let data: Record<string, unknown>;
      try {
        data = (await response.json()) as Record<string, unknown>;
      } catch {
        throw new Error("The licence signer's record is not JSON.");
      }
      if (
        data?.v !== 1 ||
        !orNull(data.publicKey) ||
        !Array.isArray(data.licences) ||
        !Array.isArray(data.routine)
      )
        throw new Error("The licence signer's record is not version 1.");
      const licences = data.licences.map(signingOf);
      const routine = data.routine.map(routineOf);
      if (
        licences.some((row) => row === null) ||
        routine.some((row) => row === null)
      )
        throw new Error(
          "The licence signer's record holds a row the board cannot read.",
        );
      return {
        publicKey: data.publicKey,
        licences: licences as Signing[],
        routine: routine as RoutineSignings[],
      };
    },
  };
}

// ---- GitHub issues and PRs ---------------------------------------------------------------------

type GitHubIssue = {
  number: number;
  title: string;
  state: "open" | "closed";
  html_url: string;
  updated_at: string;
  labels: Array<{ name?: string } | string>;
  pull_request?: { merged_at?: string | null };
};

/**
 * GitHub's REST API with a fine-grained, read-only token (Issues: read, Pull requests: read, on
 * this one repository). Without a token it is "not connected" and sends nothing.
 */
export function githubIssues(options: {
  repo: string;
  token?: string;
  fetch?: typeof fetch;
  apiBase?: string;
}): IssueSource {
  const send = options.fetch ?? fetch;
  const base = options.apiBase ?? "https://api.github.com";
  return {
    async list() {
      if (!options.token) return null;
      const response = await send(
        `${base}/repos/${options.repo}/issues?state=all&per_page=100&sort=updated`,
        {
          headers: {
            accept: "application/vnd.github+json",
            authorization: `Bearer ${options.token}`,
            "x-github-api-version": "2022-11-28",
            "user-agent": "blackark-control-board",
          },
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!response.ok) throw new Error(`GitHub answered ${response.status}.`);
      const items = (await response.json()) as GitHubIssue[];
      return items.map((item) => ({
        number: item.number,
        title: item.title,
        kind: item.pull_request ? "pr" : "issue",
        state:
          item.pull_request?.merged_at != null
            ? "merged"
            : item.state === "open"
              ? "open"
              : "closed",
        labels: item.labels
          .map((label) => (typeof label === "string" ? label : label.name))
          .filter((name): name is string => !!name),
        url: item.html_url,
        updatedAt: item.updated_at,
      }));
    },
  };
}

// ---- A minute's memory -------------------------------------------------------------------------

/**
 * Keeps a source's last answer for `ttlMs`, and the last good answer when a later call fails, so a
 * page still shows something, marked with when it was fetched and the error. One request at a time.
 */
export function remembered<T>(
  load: () => Promise<T>,
  ttlMs: number,
  now: () => number = Date.now,
): () => Promise<{
  value: T | null;
  fetchedAt: number | null;
  error?: string;
}> {
  let last: { value: T; at: number } | null = null;
  let lastError: { message: string; at: number } | null = null;
  let running: Promise<void> | null = null;
  return async () => {
    const fresh = (at: number | undefined) =>
      at !== undefined && now() - at < ttlMs;
    if (!fresh(last?.at) && !fresh(lastError?.at)) {
      running ??= load()
        .then((value) => {
          last = { value, at: now() };
          lastError = null;
        })
        .catch((error: unknown) => {
          lastError = {
            message: error instanceof Error ? error.message : String(error),
            at: now(),
          };
        })
        .finally(() => {
          running = null;
        });
      await running;
    }
    const kept = last as { value: T; at: number } | null;
    const failed = lastError as { message: string; at: number } | null;
    return {
      value: kept?.value ?? null,
      fetchedAt: kept?.at ?? null,
      ...(failed ? { error: failed.message } : {}),
    };
  };
}
