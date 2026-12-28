/**
 * Whether this install is activated (#109, v0.1.42): a trial activation code, a paid licence key, or
 * the trial setup file. Amgad, 16 Nov: no access without one of the two.
 *
 * REQUIRED ON A DESKTOP INSTALL ONLY. The desktop app starts the server with
 * `ARK_ACTIVATION_REQUIRED=true`; a hosted deployment, a developer's machine and CI leave it unset,
 * and there nothing here changes anything until a code is typed.
 *
 * WHAT COUNTS, FIRST MATCH WINS:
 * 1. A paid licence key whose `validUntil` has not passed.
 * 2. The trial setup file (`trial_state`), converted to paid by an unlock code, or still running.
 * 3. A trial activation code whose end has not passed.
 * Otherwise the install is not activated, or its trial ended, or its licence expired: the app shows
 * the Activate screen and nothing runs. Conversations, employees and settings are kept.
 *
 * THE CLOCK. Every end is compared with the later of the computer's clock and the latest time this
 * install has seen, as for the trial, so turning the clock back does not bring a key back.
 *
 * FETCHING THE KEY (v0.1.44 renewal; v0.1.49 also before there is one). The install asks
 * blackark.uk (the key's `renewUrl`, or `checkin/renew/`) for its licence key: on start-up, every
 * five minutes while on a trial or waiting on Activate, every 20 seconds for 30 minutes after the
 * buy page is opened from the app, and once a day when paid. It sends the customer id, this
 * install's random id, the version, the end and number of the key in hand, and BlackArk's own proof
 * that this is that customer's install (its signed trial setup file, activation code or licence key,
 * exactly as BlackArk issued it; install-proof.ts). Nothing else: no conversation, name or file. A
 * key that comes back is applied exactly as a typed key is, so a payment unlocks the app by itself.
 *
 * THE DAILY CHECK-IN (v0.1.72; Amgad, 15 Dec 2026). An install activated by a licence key or a trial
 * activation code checks in once a day to blackark.uk's check-in (`checkin/`, next to the licence
 * address), as a trial profile's install always has, so the Control Board sees every install. Same
 * request as the profile's (service.ts), with the key or code as its proof: the customer id, this
 * install's random id, the version, the state and days left, and counts only (counts.ts). Not when
 * the trial profile names a check-in address of its own: that install already reports there.
 */
import type { KeyObject } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  type ActivationCode,
  codeAction,
  readActivationCode,
} from "../../../shared/activation";
import {
  agentLimitFor,
  DEFAULT_AGENTS_PER_SEAT,
  planById,
  planHasAgentTiers,
} from "../../../shared/plans";
import {
  CODE_PREFIX,
  decodeBase64Url,
  TRIAL_ADDONS,
  type TrialAddon,
  TrialFormatError,
} from "../../../shared/trial";
import { selfServeTrialShapeOk } from "../../../shared/trial-public-key";
import { signedByAny } from "../../../shared/trial-sign";
import type { Entitlement } from "../accounts/store";
import type { Database } from "../db/client";
import { activationState } from "../db/schema";
import type { CheckInCounts } from "./counts";
import { installIdentity, preActivationInstallId } from "./install-proof";
import {
  TrialRefusedError,
  type TrialService,
  type TrialView,
} from "./service";

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

export type ActivationState =
  | "none"
  | "trial"
  | "paid"
  | "ended"
  | "expired"
  /** A licence that renews, not confirmed by BlackArk for this install within 3 days (8 Dec 2026). */
  | "unconfirmed";

/**
 * How long a licence that renews keeps working without BlackArk confirming it (Amgad, 8 Dec 2026:
 * 3 days). A key issued for use offline (no renewal address in it) is not affected.
 */
export const CONFIRM_WITHIN_DAYS = 3;

export type ActivationView = {
  /** Whether this install must be activated before anything runs. */
  required: boolean;
  /** Whether it may be used now: activated, or not required. */
  allowed: boolean;
  state: ActivationState;
  /** What decided `state`. */
  source: "license" | "trial-code" | "trial-profile" | null;
  customerId: string | null;
  /** From the trial setup file only; a code carries no name. */
  customerName: string | null;
  planId: string | null;
  planName: string | null;
  /** The trial's end, or the licence's last valid moment. Null for paid with no end. */
  until: string | null;
  daysLeft: number | null;
  seats: number | null;
  /**
   * Ark Team's tier (v0.1.49): digital employees per seat from the licence key, 5 for a team key
   * without one or a team trial code. Null for every other plan and for the trial setup file.
   */
  agentsPerSeat: number | null;
  /** How many digital employees this install may have (agent-limit.ts). Null: no limit. */
  agentLimit: number | null;
  addons: TrialAddon[];
  /** The renewal host only. */
  renewHost: string | null;
  lastRenewAt: string | null;
  lastRenewError: string | null;
  /** Whether this build can check each kind of signature at all. */
  keys: { trial: boolean; license: boolean };
  /**
   * BlackArk's buy page for this install's customer (v0.1.49), while there is something to buy:
   * activation is required, the customer is known, and it is not paid. Null otherwise.
   */
  buyUrl: string | null;
  /** Whether a free trial can be started here by email (v0.1.58): self-serve, nothing activated yet. */
  selfServeTrial: boolean;
  /** When a key fetched after a payment activated this install, since the server started. */
  paymentReceivedAt: string | null;
};

/** Where an install asks for its licence key when the key it has names none, or it has none yet. */
export const DEFAULT_LICENSE_URL = "https://blackark.uk/checkin/renew/";
/** BlackArk's buy page (infra/blackark-checkin/checkin/buy/), opened with the customer id. */
export const DEFAULT_BUY_URL = "https://blackark.uk/checkin/buy/";
/** The only page the phone add-on's buy link may send the browser to: the payment processor's. */
const CHECKOUT_PAGE = "https://checkout.stripe.com/";

/** After the buy page opens, ask this often for this long (Amgad, 19 Nov: no manual step). */
const FAST_EVERY = 20 * 1000;
const FAST_FOR = 30 * MINUTE;
/** While on a trial or waiting on Activate. */
const SLOW_EVERY = 5 * MINUTE;

/**
 * Whether to ask blackark.uk for the key now (v0.1.49): on start-up; every 20 seconds for 30 minutes
 * after the buy page opened; every five minutes while not paid; once paid, once a day as before, and
 * hourly after a failure.
 */
export function keyFetchDue(state: {
  paid: boolean;
  lastAttemptAt: Date | null;
  lastRenewAt: Date | null;
  failed: boolean;
  fastUntil: Date | null;
  /**
   * Until when the phone add-on's payment page is open (15 Dec 2026): every 20 seconds then, paid or
   * not, since the add-on reaches a paid install as a new key too.
   */
  addonFastUntil?: Date | null;
  now: Date;
}): boolean {
  const now = state.now.getTime();
  const since = (at: Date | null) =>
    at ? now - at.getTime() : Number.POSITIVE_INFINITY;
  if (state.addonFastUntil && now < state.addonFastUntil.getTime())
    return since(state.lastAttemptAt) >= FAST_EVERY;
  if (state.paid) {
    if (state.failed) return since(state.lastAttemptAt) >= 60 * MINUTE;
    return since(state.lastRenewAt) >= DAY - 5 * MINUTE;
  }
  const fast = state.fastUntil !== null && now < state.fastUntil.getTime();
  return since(state.lastAttemptAt) >= (fast ? FAST_EVERY : SLOW_EVERY);
}

export type AppliedCode = {
  kind: "trial" | "license" | "extend" | "end" | "paid";
  /** False when the same key, or an older one, was typed again. */
  changed: boolean;
  activation: ActivationView;
};

type Row = typeof activationState.$inferSelect;

export const NOT_ACTIVATED_MESSAGE =
  "ArkAgent is not activated on this computer. Enter your trial activation code or your licence key.";

export const UNCONFIRMED_MESSAGE =
  "ArkAgent could not confirm your licence with BlackArk in the last 3 days. Connect this computer to the internet: ArkAgent checks again by itself within a few minutes, and your conversations and settings are kept.";

/** A confirmation from blackark.uk's renew/ (8 Dec 2026), read from its signed text, or null. */
export function readConfirmation(
  payload: string,
): { customer: string; installId: string; at: Date } | null {
  try {
    const raw = JSON.parse(decodeBase64Url(payload)) as Record<string, unknown>;
    const at = typeof raw.at === "string" ? new Date(raw.at) : null;
    if (
      raw.v !== 1 ||
      raw.action !== "confirm" ||
      typeof raw.customer !== "string" ||
      typeof raw.installId !== "string" ||
      !at ||
      Number.isNaN(at.getTime())
    ) {
      return null;
    }
    return { customer: raw.customer, installId: raw.installId, at };
  } catch {
    return null;
  }
}

/**
 * BlackArk's signed word that a customer's add-ons are on, for one install (renew/, 15 Dec 2026): for
 * the phone add-on bought in the app on a subscription of its own, which no key carries. Read from
 * its signed text, or null.
 */
export function readAddonGrant(payload: string): {
  customer: string;
  installId: string;
  addons: TrialAddon[];
  at: Date;
} | null {
  try {
    const raw = JSON.parse(decodeBase64Url(payload)) as Record<string, unknown>;
    const at = typeof raw.at === "string" ? new Date(raw.at) : null;
    if (
      raw.v !== 1 ||
      raw.action !== "addons" ||
      typeof raw.customer !== "string" ||
      typeof raw.installId !== "string" ||
      !Array.isArray(raw.addons) ||
      !at ||
      Number.isNaN(at.getTime())
    ) {
      return null;
    }
    const addons = raw.addons.filter((one): one is TrialAddon =>
      (TRIAL_ADDONS as readonly unknown[]).includes(one),
    );
    return { customer: raw.customer, installId: raw.installId, addons, at };
  } catch {
    return null;
  }
}

function addonsOf(row: Row | undefined): TrialAddon[] {
  return row?.addons ? (row.addons.split(",") as TrialAddon[]) : [];
}

function dayOf(iso: string): string {
  return iso.slice(0, 10);
}

/**
 * The tier a stored code carries (v0.1.49), read back from its signed payload so no new column is
 * needed: 5, 10 or 20 for a team key that names it, the default 5 for a team key or trial code that
 * does not, null for every other plan.
 */
function agentsPerSeatOf(row: Row): number | null {
  if (!planHasAgentTiers(row.planId)) return null;
  try {
    const { code } = readActivationCode(
      `${CODE_PREFIX}${row.payload}.${row.signature}`,
    );
    if (code.action === "license" && code.maxAgents) return code.maxAgents;
  } catch {
    // A row this build wrote itself is always readable; the default is the safe answer anyway.
  }
  return DEFAULT_AGENTS_PER_SEAT;
}

export type ActivationService = ReturnType<typeof createActivationService>;

export function createActivationService(
  database: Database,
  options: {
    required: boolean;
    trialKeys: readonly KeyObject[];
    licenseKeys: readonly KeyObject[];
    /**
     * blackark.uk's self-serve trial keys (v0.1.58): trusted only for a short Ark Team trial code
     * (`selfServeTrialShapeOk`), never for anything else.
     */
    selfServeKeys?: readonly KeyObject[];
    /** Where a self-serve trial is started (blackark.uk's checkin/trial/). */
    trialUrl?: string;
    trial: TrialService;
    version: string;
    now?: () => Date;
    fetch?: typeof fetch;
    /** Where to ask for the key when the key in hand names no renewal address (v0.1.49). */
    licenseUrl?: string;
    buyUrl?: string;
    /** How often the scheduler looks whether asking is due; tests make it short. */
    tickMs?: number;
    /** The counts a check-in carries (counts.ts). Absent, or failing: the check-in goes without. */
    counts?: () => Promise<CheckInCounts>;
    /** Where the daily check-in goes; blackark.uk's `checkin/`, next to the licence address, unless set. */
    checkInUrl?: string;
  },
) {
  const { trial } = options;
  const now = options.now ?? (() => new Date());
  const send = options.fetch ?? fetch;
  const licenseUrl = options.licenseUrl ?? DEFAULT_LICENSE_URL;
  const buyUrl = options.buyUrl ?? DEFAULT_BUY_URL;
  const trialUrl = options.trialUrl ?? new URL("../trial/", buyUrl).toString();
  const checkInUrl =
    options.checkInUrl ?? new URL("../", licenseUrl).toString();
  /** A self-serve trial being started: the email the code went to, and this install's id for it. */
  let selfServePending: {
    email: string;
    installId: string;
    at: number;
  } | null = null;
  /** In memory: since this server started. A restart asks again at once, which is what is wanted. */
  const fetching = {
    lastAttemptAt: null as Date | null,
    lastError: null as string | null,
    lastSuccessAt: null as Date | null,
    fastUntil: null as Date | null,
    /** Until when the phone add-on's payment page is open (15 Dec 2026). */
    addonFastUntil: null as Date | null,
    paymentReceivedAt: null as Date | null,
  };
  /**
   * BlackArk's signed word that add-ons are on for this install (renew/, 15 Dec 2026), checked when it
   * came. In memory: renew/ sends it with every answer, and an install asks soon after it starts.
   */
  let addonGrant: {
    customer: string;
    installId: string;
    addons: TrialAddon[];
    at: Date;
  } | null = null;

  /** The add-ons BlackArk's word says are on for this customer now: within CONFIRM_WITHIN_DAYS. */
  function grantedAddons(customerId: string | null): TrialAddon[] {
    if (!addonGrant || !customerId || addonGrant.customer !== customerId)
      return [];
    const age = now().getTime() - addonGrant.at.getTime();
    return age <= CONFIRM_WITHIN_DAYS * DAY ? addonGrant.addons : [];
  }

  /**
   * The stored activation, only while it is still exactly what BlackArk signed (Amgad, 8 Dec 2026).
   * The row keeps the signed text it was made from; on every read that text is checked against the
   * keys built into this release, and every column the checks use must match it. Otherwise it counts
   * as no activation, and the next key typed in replaces it.
   */
  async function load(): Promise<Row | undefined> {
    const [row] = await database.select().from(activationState).limit(1);
    if (!row) return undefined;
    if (stillSigned(row)) return row;
    console.error(
      JSON.stringify({ type: "activation-row-untrusted", kind: row.kind }),
    );
    return undefined;
  }

  /**
   * When BlackArk last confirmed this licence for this install: its signed confirmation, checked
   * against the built-in licence keys on every read, for this customer and this install. Null when
   * there is none that checks.
   */
  function confirmedAt(row: Row): Date | null {
    if (!row.confirmedPayload || !row.confirmedSignature) return null;
    if (
      !signedByAny(
        options.licenseKeys,
        row.confirmedPayload,
        row.confirmedSignature,
      )
    ) {
      return null;
    }
    const read = readConfirmation(row.confirmedPayload);
    if (
      !read ||
      read.customer !== row.customerId ||
      read.installId !== row.installId
    ) {
      return null;
    }
    return read.at;
  }

  /**
   * Whether a licence still counts as paid here: one without a renewal address always does; one
   * that renews only within CONFIRM_WITHIN_DAYS of the later of its own issue and BlackArk's last
   * confirmation. Not asked where activation is not required.
   */
  function confirmedRecently(row: Row): boolean {
    if (!options.required || !row.renewUrl) return true;
    const confirmed = confirmedAt(row);
    const latest = Math.max(
      row.issuedAt.getTime(),
      confirmed ? confirmed.getTime() : 0,
    );
    // The clock as it is now, not the latest time this install has seen: a clock that was once
    // set ahead and then corrected must not keep a paying customer blocked (v0.1.70, L2).
    return now().getTime() - latest <= CONFIRM_WITHIN_DAYS * DAY;
  }

  function stillSigned(row: Row): boolean {
    const keys =
      row.kind === "license"
        ? options.licenseKeys
        : [...options.trialKeys, ...(options.selfServeKeys ?? [])];
    if (!signedByAny(keys, row.payload, row.signature)) return false;
    let code: ActivationCode;
    try {
      ({ code } = readActivationCode(
        `${CODE_PREFIX}${row.payload}.${row.signature}`,
      ));
    } catch {
      return false;
    }
    // Signed only by the self-serve key: still only the short Ark Team trial it may sign (v0.1.58),
    // checked against its own issue date so the limits hold whenever it is read.
    if (
      row.kind !== "license" &&
      !signedByAny(options.trialKeys, row.payload, row.signature) &&
      !selfServeTrialShapeOk(code, Date.parse(code.issuedAt))
    ) {
      return false;
    }
    const until = code.action === "license" ? code.validUntil : code.until;
    return (
      code.action === row.kind &&
      code.customer === row.customerId &&
      code.nonce === row.nonce &&
      code.plan === row.planId &&
      (code.action === "license" ? code.seats : null) === row.seats &&
      (code.addons ?? []).join(",") === row.addons &&
      new Date(until).getTime() === row.validUntil.getTime() &&
      new Date(code.issuedAt).getTime() === row.issuedAt.getTime() &&
      (code.action === "license" ? (code.renewUrl ?? null) : null) ===
        row.renewUrl
    );
  }

  /** The later of the clock and what this install has seen, remembered as it moves forward. */
  async function seenNow(row: Row | undefined): Promise<Date> {
    const clock = now();
    if (!row) return clock;
    if (clock.getTime() > row.latestSeenAt.getTime() + MINUTE) {
      await database
        .update(activationState)
        .set({ latestSeenAt: clock })
        .where(eq(activationState.id, row.id));
      return clock;
    }
    return clock.getTime() > row.latestSeenAt.getTime()
      ? clock
      : row.latestSeenAt;
  }

  function daysLeft(until: Date, at: Date): number {
    const left = until.getTime() - at.getTime();
    return left <= 0 ? 0 : Math.ceil(left / DAY);
  }

  async function resolve(): Promise<{
    view: ActivationView;
    row: Row | undefined;
    profile: TrialView | null;
  }> {
    const [row, profile] = await Promise.all([load(), trial.current()]);
    const at = await seenNow(row);
    let renewHost: string | null = null;
    try {
      renewHost = row?.renewUrl ? new URL(row.renewUrl).host : null;
    } catch {
      renewHost = null;
    }
    const base = {
      required: options.required,
      seats: null as number | null,
      agentsPerSeat: null as number | null,
      agentLimit: null as number | null,
      addons: [] as TrialAddon[],
      renewHost,
      // A licence key keeps its renewal on file; before there is one, what this server last heard.
      lastRenewAt:
        (row?.kind === "license"
          ? row.lastRenewAt
          : fetching.lastSuccessAt
        )?.toISOString() ?? null,
      lastRenewError:
        (row?.kind === "license" ? row.lastRenewError : fetching.lastError) ??
        null,
      keys: {
        trial: options.trialKeys.length > 0,
        license: options.licenseKeys.length > 0,
      },
      buyUrl: null as string | null,
      selfServeTrial: false,
      paymentReceivedAt: fetching.paymentReceivedAt?.toISOString() ?? null,
    };
    const fromRow = (state: ActivationState) => ({
      ...base,
      allowed: state === "trial" || state === "paid" || !options.required,
      state,
      source:
        row?.kind === "license"
          ? ("license" as const)
          : ("trial-code" as const),
      customerId: row?.customerId ?? null,
      customerName:
        profile?.customerId === row?.customerId
          ? (profile?.customerName ?? null)
          : null,
      planId: row?.planId ?? null,
      planName: row ? (planById(row.planId)?.name ?? row.planId) : null,
      until: row?.validUntil.toISOString() ?? null,
      daysLeft: row ? daysLeft(row.validUntil, at) : null,
      seats: row?.seats ?? null,
      agentsPerSeat: row ? agentsPerSeatOf(row) : null,
      agentLimit: row
        ? agentLimitFor({
            planId: row.planId,
            agentsPerSeat: agentsPerSeatOf(row),
            seats: row.seats,
          })
        : null,
      addons: addonsOf(row),
    });
    const fromProfile = (state: ActivationState, view: TrialView) => ({
      ...base,
      allowed: state === "trial" || state === "paid" || !options.required,
      state,
      source: "trial-profile" as const,
      customerId: view.customerId,
      customerName: view.customerName,
      planId: view.planId,
      planName: view.planName,
      until: view.status === "paid" ? null : view.endsAt,
      daysLeft: view.status === "paid" ? null : view.daysLeft,
      // The signed roster's own size, or 5 when it names nobody (Amgad's brief, 19 Nov).
      agentLimit: planHasAgentTiers(view.planId)
        ? view.rosterSize > 0
          ? view.rosterSize
          : DEFAULT_AGENTS_PER_SEAT
        : null,
    });
    const rowActive = row ? at.getTime() < row.validUntil.getTime() : false;
    let view: ActivationView;
    if (row?.kind === "license" && rowActive && !confirmedRecently(row))
      view = fromRow("unconfirmed");
    else if (row?.kind === "license" && rowActive) view = fromRow("paid");
    else if (profile?.status === "paid") view = fromProfile("paid", profile);
    else if (profile?.status === "trial") view = fromProfile("trial", profile);
    else if (row?.kind === "trial" && rowActive) view = fromRow("trial");
    else if (row?.kind === "license") view = fromRow("expired");
    else if (profile) view = fromProfile("ended", profile);
    else if (row) view = fromRow("ended");
    else {
      view = {
        ...base,
        allowed: !options.required,
        state: "none",
        source: null,
        customerId: null,
        customerName: null,
        planId: null,
        planName: null,
        until: null,
        daysLeft: null,
      };
    }
    if (view.state === "trial" || view.state === "paid") {
      for (const addon of grantedAddons(view.customerId)) {
        if (!view.addons.includes(addon)) view.addons = [...view.addons, addon];
      }
    }
    view.selfServeTrial =
      options.required &&
      view.state === "none" &&
      (options.selfServeKeys?.length ?? 0) > 0;
    if (options.required && view.customerId && view.state !== "paid") {
      // The existing buy page (buy/index.php): the plan, and the phone add-on when this install's
      // trial carries it, so the customer pays for what they tried in one checkout.
      const phone =
        view.addons.includes("phone") || (await trial.addonEnabled("phone"));
      view.buyUrl = `${buyUrl}?customer=${encodeURIComponent(view.customerId)}${phone ? "&phone=1" : ""}`;
    }
    return { view, row, profile };
  }

  /**
   * The buy link signed by blackark.uk for this install (v0.1.57; the independent assessment of 26
   * Nov, F1): the buy page carries the customer id to Stripe and the licence key is made for it, so
   * blackark.uk signs a link only after checking this install's proof (buy/link/). Null when it
   * cannot, as before blackark.uk has the new pages: the unsigned link is then used, which blackark.uk
   * accepts until `buy_requires_token` is on.
   */
  async function signedBuyUrl(
    customerId: string,
    unsigned: string,
    /** The phone answering add-on alone (15 Dec 2026): the link must then end with it. */
    addPhone = false,
  ): Promise<string | null> {
    const who = await installIdentity(database);
    if (!who || who.customerId !== customerId) return null;
    try {
      const response = await send(new URL("link/", buyUrl), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          customerId: who.customerId,
          installId: who.installId,
          proof: who.proof,
          ...(addPhone
            ? { addPhone: true }
            : unsigned.includes("&phone=1")
              ? { phone: true }
              : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) return null;
      const body = (await response.json().catch(() => ({}))) as {
        buyUrl?: unknown;
      };
      // Only this customer's buy page, nowhere else.
      const prefix = `${buyUrl}?customer=${encodeURIComponent(customerId)}&`;
      return typeof body.buyUrl === "string" &&
        body.buyUrl.length <= 400 &&
        body.buyUrl.startsWith(prefix) &&
        (!addPhone || body.buyUrl.endsWith("&addphone=1"))
        ? body.buyUrl
        : null;
    } catch {
      return null;
    }
  }

  /** One request to blackark.uk's trial page; its status and what it said. */
  async function askTrial(body: Record<string, unknown>): Promise<{
    status: number;
    error?: string;
    code?: unknown;
  }> {
    try {
      const response = await send(trialUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      const parsed = (await response.json().catch(() => ({}))) as {
        error?: unknown;
        code?: unknown;
      };
      return {
        status: response.status,
        ...(typeof parsed.error === "string"
          ? { error: parsed.error.slice(0, 300) }
          : {}),
        ...(parsed.code !== undefined ? { code: parsed.code } : {}),
      };
    } catch {
      return {
        status: 0,
        error:
          "BlackArk could not be reached. Check the internet connection and try again.",
      };
    }
  }

  async function current(): Promise<ActivationView> {
    return (await resolve()).view;
  }

  function checkSigned(
    keys: readonly KeyObject[],
    payload: string,
    signature: string,
    what: string,
  ) {
    if (keys.length === 0) {
      throw new TrialRefusedError(
        `This version of ArkAgent cannot check a ${what} yet. Ask BlackArk for the current version.`,
      );
    }
    if (!signedByAny(keys, payload, signature)) {
      throw new TrialRefusedError(`This ${what} is not signed by BlackArk.`);
    }
  }

  /** Stores a checked trial activation code or licence key. */
  async function activate(
    payload: string,
    signature: string,
    code: ActivationCode,
    quiet = false,
    /** Only from `confirmTrial` (v0.1.58 review, M2): a self-serve code is not typed in. */
    allowSelfServe = false,
  ): Promise<boolean> {
    const isLicense = code.action === "license";
    const what = isLicense ? "licence key" : "trial activation code";
    const selfServe =
      !isLicense &&
      (options.selfServeKeys?.length ?? 0) > 0 &&
      !signedByAny(options.trialKeys, payload, signature) &&
      signedByAny(options.selfServeKeys ?? [], payload, signature);
    if (selfServe) {
      // A self-serve trial: only ever a short Ark Team trial (v0.1.58).
      if (!allowSelfServe || !selfServeTrialShapeOk(code, now().getTime()))
        throw new TrialRefusedError(`This ${what} is not signed by BlackArk.`);
    } else {
      checkSigned(
        isLicense ? options.licenseKeys : options.trialKeys,
        payload,
        signature,
        what,
      );
    }
    const { row, profile } = await resolve();
    const owner = profile?.customerId ?? row?.customerId;
    if (owner && owner !== code.customer) {
      throw new TrialRefusedError(
        `This ${what} is for another customer than the one this computer is set up for.`,
      );
    }
    const at = await seenNow(row);
    const until = new Date(isLicense ? code.validUntil : code.until);
    if (until.getTime() <= at.getTime()) {
      throw new TrialRefusedError(
        isLicense
          ? `This licence key expired on ${dayOf(until.toISOString())}. The renewed key is sent after each payment.`
          : `This trial activation code ended on ${dayOf(until.toISOString())}.`,
      );
    }
    if (row) {
      const rowActive = at.getTime() < row.validUntil.getTime();
      if (row.payload === payload) return false;
      if (!isLicense && row.kind === "license" && rowActive) {
        throw new TrialRefusedError(
          "This computer already has a paid licence. A trial code is not needed.",
        );
      }
      // A tier switch or a seat change (v0.1.49) re-signs the key for the same paid period: same end,
      // issued later. That one replaces the key on file; anything else that ends no later does not.
      const reissued =
        isLicense &&
        row.kind === "license" &&
        row.customerId === code.customer &&
        row.validUntil.getTime() === until.getTime() &&
        new Date(code.issuedAt).getTime() > row.issuedAt.getTime();
      if (
        row.kind === code.action &&
        row.validUntil.getTime() >= until.getTime() &&
        !reissued
      ) {
        if (quiet) return false;
        throw new TrialRefusedError(
          isLicense
            ? "This computer already has a licence key that lasts as long or longer."
            : "This computer already has a trial code that lasts as long or longer.",
        );
      }
    }
    const values = {
      // A self-serve trial keeps the install id blackark.uk saw, so its one-per-computer rule holds.
      ...(selfServe && selfServePending
        ? { installId: selfServePending.installId }
        : {}),
      kind: code.action,
      customerId: code.customer,
      payload,
      signature,
      nonce: code.nonce,
      planId: code.plan,
      seats: isLicense ? code.seats : null,
      addons: (code.addons ?? []).join(","),
      issuedAt: new Date(code.issuedAt),
      validUntil: until,
      renewUrl: isLicense ? (code.renewUrl ?? null) : null,
      lastRenewError: null,
      updatedAt: now(),
    };
    await database
      .insert(activationState)
      .values({ id: "install", ...values, latestSeenAt: at })
      .onConflictDoUpdate({ target: activationState.id, set: values });
    return true;
  }

  async function blocked(base: Entitlement, view: ActivationView) {
    if (view.state === "expired") {
      return {
        ...base,
        canRun: false,
        blockedCode: "license_expired" as const,
        blockedReason: `Your licence ended on ${dayOf(view.until ?? "")}. Your conversations and settings are kept. Enter your renewed licence key to continue.`,
      };
    }
    if (view.state === "unconfirmed") {
      return {
        ...base,
        canRun: false,
        blockedCode: "license_unconfirmed" as const,
        blockedReason: UNCONFIRMED_MESSAGE,
      };
    }
    if (view.state === "ended") {
      return {
        ...base,
        canRun: false,
        blockedCode: "trial_ended" as const,
        blockedReason: `Your trial ended on ${dayOf(view.until ?? "")}. Your conversations and settings are kept. Enter a licence key or an unlock code to continue.`,
      };
    }
    return {
      ...base,
      canRun: false,
      blockedCode: "not_activated" as const,
      blockedReason: NOT_ACTIVATED_MESSAGE,
    };
  }

  /**
   * Keeps BlackArk's confirmation when it checks: signed with a built-in licence key, for the
   * licence on file and this install, and dated now (within a few minutes either way). Anything
   * else is not kept, and the licence goes on counting from the last one that was.
   */
  async function keepConfirmation(text: string, installId: string) {
    const [payload, signature, extra] = text.split(".");
    if (!payload || !signature || extra !== undefined) return;
    if (!signedByAny(options.licenseKeys, payload, signature)) return;
    const read = readConfirmation(payload);
    const row = await load();
    if (
      !read ||
      row?.kind !== "license" ||
      read.customer !== row.customerId ||
      read.installId !== installId ||
      read.installId !== row.installId
    ) {
      return;
    }
    // Dated by BlackArk, not by this computer's clock, which may be wrong (Security Engineer,
    // v0.1.70, H1): kept whatever the local time says, as long as it is not older than the one kept.
    const kept = confirmedAt(row);
    if (kept && kept.getTime() >= read.at.getTime()) return;
    await database
      .update(activationState)
      .set({ confirmedPayload: payload, confirmedSignature: signature })
      .where(eq(activationState.id, row.id));
  }

  /**
   * BlackArk's word on add-ons, when it checks: signed with a built-in licence key, for this customer
   * and this install, and dated within a few minutes of now. Otherwise nothing.
   */
  function checkAddonGrant(
    text: string,
    customerId: string,
    installId: string,
  ): typeof addonGrant {
    const [payload, signature, extra] = text.split(".");
    if (!payload || !signature || extra !== undefined) return null;
    if (!signedByAny(options.licenseKeys, payload, signature)) return null;
    const read = readAddonGrant(payload);
    if (
      !read ||
      read.customer !== customerId ||
      read.installId !== installId ||
      Math.abs(read.at.getTime() - now().getTime()) > 10 * MINUTE
    )
      return null;
    return read;
  }

  /**
   * Asks blackark.uk for this install's licence key, and takes it if it is a newer one (v0.1.44
   * renewal; v0.1.49 also before there is a key, so a payment unlocks the app with nothing typed).
   *
   * Sent: the customer id, this install's random id, the version, the end of the key in hand (null
   * the start of time when there is none), its number, and BlackArk's own proof that this is that customer's install
   * (install-proof.ts). A key that comes back is applied exactly as a typed one: the same signature
   * check, the same customer check, the same rule that only a longer key replaces one.
   */
  /**
   * The activation that checks in itself: a licence key or trial activation code, on an install whose
   * trial profile names no check-in address. Undefined otherwise.
   */
  async function checkInRow(): Promise<Row | undefined> {
    const row = await load();
    if (!row) return undefined;
    const profile = await trial.current();
    return profile?.checkInHost ? undefined : row;
  }

  /** Once a day, and hourly after a failure; never with nothing to report. */
  /**
   * Whether this run of the app has reported yet. The first check-in of every run is due at once,
   * so an install that has just been updated tells blackark.uk its new version straight away
   * rather than up to a day later (the Control Board showed 0.1.74 for an install on 0.1.76).
   */
  let reportedThisRun = false;

  async function checkInDue(): Promise<boolean> {
    const row = await checkInRow();
    if (!row) return false;
    if (row.lastCheckInError) {
      return (
        now().getTime() - (row.lastCheckInAt?.getTime() ?? 0) >= 60 * MINUTE &&
        now().getTime() - row.updatedAt.getTime() >= 60 * MINUTE
      );
    }
    if (!reportedThisRun) return true;
    const last = row.lastCheckInAt?.getTime() ?? 0;
    return now().getTime() - last >= DAY - 5 * MINUTE;
  }

  /** Reports this install to blackark.uk (v0.1.72), as the trial profile's check-in does. */
  async function checkIn(): Promise<"sent" | "none" | "failed"> {
    const row = await checkInRow();
    if (!row) return "none";
    const { view } = await resolve();
    let counts: CheckInCounts | Record<string, never> = {};
    try {
      counts = (await options.counts?.()) ?? {};
    } catch {
      counts = {};
    }
    const status =
      view.state === "paid"
        ? "paid"
        : view.state === "trial"
          ? "trial"
          : "ended";
    const body = {
      customerId: row.customerId,
      installId: row.installId,
      version: options.version,
      status,
      daysLeft: Math.min(10_000, Math.max(0, view.daysLeft ?? 0)),
      ...(view.until ? { endsAt: view.until } : {}),
      ...counts,
      // The key or code itself, exactly as BlackArk signed it: blackark.uk checks it.
      proof: { kind: "code", payload: row.payload, signature: row.signature },
    };
    let error: string | null = null;
    try {
      const response = await send(checkInUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
        redirect: "error",
      });
      await response.body?.cancel();
      if (!response.ok)
        error = `The check-in was refused (${response.status}).`;
    } catch {
      error = "The check-in address could not be reached.";
    }
    await database
      .update(activationState)
      .set(
        error
          ? { lastCheckInError: error, updatedAt: now() }
          : { lastCheckInAt: now(), lastCheckInError: null },
      )
      .where(eq(activationState.id, row.id));
    if (!error) reportedThisRun = true;
    return error ? "failed" : "sent";
  }

  async function fetchKey(): Promise<
    "activated" | "renewed" | "unchanged" | "none" | "failed"
  > {
    const who = await installIdentity(database);
    if (!who) return "none";
    const row = await load();
    const license = row?.kind === "license" ? row : undefined;
    const url = license?.renewUrl ?? licenseUrl;
    // A licence only waiting for BlackArk's confirmation was paid: a key now is a renewal.
    const wasPaid = ["paid", "unconfirmed"].includes((await current()).state);
    fetching.lastAttemptAt = now();
    let error: string | null = null;
    let outcome: "activated" | "renewed" | "unchanged" = "unchanged";
    let confirmation: string | null = null;
    try {
      const response = await send(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          customerId: who.customerId,
          installId: who.installId,
          version: options.version,
          ...(license ? { nonce: license.nonce } : {}),
          // No key yet: the start of time, so today's renew/ (which needs a date) answers too.
          validUntil: (license?.validUntil ?? new Date(0)).toISOString(),
          proof: who.proof,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        error = `The renewal was refused (${response.status}).`;
      } else {
        const body = (await response.json().catch(() => ({}))) as {
          key?: unknown;
          confirmed?: unknown;
          addons?: unknown;
        };
        confirmation =
          typeof body.confirmed === "string" ? body.confirmed : null;
        // BlackArk's word on add-ons no key carries: kept when it checks, dropped when it stops coming.
        addonGrant =
          typeof body.addons === "string"
            ? checkAddonGrant(body.addons, who.customerId, who.installId)
            : null;
        if (typeof body.key === "string" && body.key.trim()) {
          const read = readActivationCode(body.key);
          if (read.code.action !== "license") {
            error = "The renewal did not send a licence key.";
          } else if (
            await activate(read.payload, read.signature, read.code, true)
          ) {
            outcome = wasPaid ? "renewed" : "activated";
          }
        }
      }
    } catch (caught) {
      error =
        caught instanceof TrialRefusedError
          ? caught.message
          : caught instanceof TrialFormatError
            ? "The renewal did not send a licence key."
            : "The renewal address could not be reached.";
    }
    if (!error && confirmation)
      await keepConfirmation(confirmation, who.installId);
    fetching.lastError = error;
    if (!error) fetching.lastSuccessAt = now();
    if (outcome === "activated") fetching.paymentReceivedAt = now();
    if (license) {
      await database
        .update(activationState)
        .set(
          error
            ? { lastRenewError: error }
            : { lastRenewAt: now(), lastRenewError: null },
        )
        .where(eq(activationState.id, license.id));
    } else if (outcome === "activated") {
      await database
        .update(activationState)
        .set({ lastRenewAt: now(), lastRenewError: null })
        .where(eq(activationState.id, "install"));
    }
    return error ? "failed" : outcome;
  }

  return {
    current,

    /** The trial setup file's view, passed through for the account summary. */
    trialCurrent: () => trial.current(),

    /**
     * Takes anything typed into the one box: a trial activation code, a licence key, or one of the
     * unlock codes (extend, end, paid) that change a trial setup file's trial.
     */
    async apply(typed: string): Promise<AppliedCode> {
      const action = codeAction(typed);
      if (action === "trial" || action === "license") {
        let read: ReturnType<typeof readActivationCode>;
        try {
          read = readActivationCode(typed);
        } catch {
          throw new TrialRefusedError(
            "This is not an activation code or a licence key. Check that it was copied whole.",
          );
        }
        const changed = await activate(read.payload, read.signature, read.code);
        return { kind: read.code.action, changed, activation: await current() };
      }
      if (action === null) {
        throw new TrialRefusedError(
          "This is not an activation code or a licence key. Check that it was copied whole.",
        );
      }
      const { action: applied } = await trial.applyCode(typed);
      return { kind: applied, changed: true, activation: await current() };
    },

    /** What the account may do, with activation, the licence and the trial all having their say. */
    async entitlement(base: Entitlement): Promise<Entitlement> {
      const { view } = await resolve();
      if (view.source === "trial-profile") {
        const fromTrial = await trial.entitlement(base);
        if (view.allowed || fromTrial.canRun === false) return fromTrial;
        return blocked(fromTrial, view);
      }
      if (view.state === "none") {
        return view.allowed ? base : blocked(base, view);
      }
      const plan = view.planId ? planById(view.planId) : undefined;
      const withPlan: Entitlement = {
        ...base,
        planId: view.planId ?? base.planId,
        planName: view.planName ?? base.planName,
        subscriptionStatus: view.state === "paid" ? "active" : "trialing",
        maxActiveBots: plan ? plan.maxActiveBots : base.maxActiveBots,
      };
      if (!base.canRun) return withPlan;
      if (view.state === "paid" || view.state === "trial") return withPlan;
      return blocked(withPlan, view);
    },

    /** A paid licence lifts the trial's block on new employees; otherwise the trial decides. */
    async createBlocked(): Promise<boolean> {
      const view = await current();
      if (view.source === "license" && view.state === "paid") return false;
      return trial.createBlocked();
    },

    async refuseCreate(): Promise<void> {
      const view = await current();
      if (view.source === "license" && view.state === "paid") return;
      await trial.refuseCreate();
    },

    onRoster: (agentId: string) => trial.onRoster(agentId),

    /**
     * Whether a profile employee's role and standing instruction are read-only here (#116). A paid
     * licence lifts it, as it lifts the block on new employees; otherwise the trial decides.
     */
    async instructionsLocked(agentId: string): Promise<boolean> {
      const view = await current();
      if (view.source === "license" && view.state === "paid") return false;
      return trial.instructionsLocked(agentId);
    },

    async lockedEmployees(): Promise<{ key: string; agentId: string }[]> {
      const view = await current();
      if (view.source === "license" && view.state === "paid") return [];
      return trial.lockedEmployees();
    },

    /** An add-on is on when the active code or key carries it, or the trial setup file does. */
    async addonEnabled(name: TrialAddon): Promise<boolean> {
      const view = await current();
      if (
        (view.state === "paid" || view.state === "trial") &&
        view.addons.includes(name)
      ) {
        return true;
      }
      return trial.addonEnabled(name);
    },

    fetchKey,
    /** The v0.1.44 name: a renewal is the same request. */
    renew: fetchKey,

    /**
     * The person opened the buy page from the app (v0.1.49): ask every 20 seconds for the next 30
     * minutes, so the key arrives moments after Stripe says paid. Returns the page to open.
     */
    /**
     * The self-serve trial (v0.1.58; Amgad, 26 Nov 2026): blackark.uk emails a 6-digit code to the
     * address given. Only on a computer that is not activated and has no trial yet.
     */
    async startTrial(input: {
      name: string;
      company: string;
      email: string;
      language: "el" | "en";
    }): Promise<void> {
      if ((await current()).state !== "none")
        throw new TrialRefusedError(
          "This computer already has a trial or a licence.",
        );
      const email = input.email.trim().toLowerCase();
      // The same id each time for this computer (the review of v0.1.58, M2), and the one its
      // activation will keep.
      const installId = await preActivationInstallId(database);
      const answer = await askTrial({
        action: "start",
        name: input.name,
        company: input.company,
        email,
        installId,
        language: input.language,
      });
      if (answer.status !== 202)
        throw new TrialRefusedError(
          answer.error ?? "The trial could not be started. Try again shortly.",
        );
      selfServePending = { email, installId, at: now().getTime() };
    },

    /** The emailed code: blackark.uk signs the trial, and it is applied here at once. */
    async confirmTrial(input: {
      email: string;
      code: string;
    }): Promise<AppliedCode> {
      const email = input.email.trim().toLowerCase();
      if (!selfServePending || selfServePending.email !== email)
        throw new TrialRefusedError(
          "Ask for a code first: write your name, company and email.",
        );
      const answer = await askTrial({
        action: "confirm",
        email,
        installId: selfServePending.installId,
        code: input.code,
      });
      if (answer.status !== 200 || typeof answer.code !== "string")
        throw new TrialRefusedError(
          answer.error ?? "The code could not be checked. Try again shortly.",
        );
      const read = readActivationCode(answer.code);
      if (read.code.action !== "trial")
        throw new TrialRefusedError("BlackArk did not send a trial code.");
      const changed = await activate(
        read.payload,
        read.signature,
        read.code,
        false,
        true,
      );
      selfServePending = null;
      return { kind: "trial", changed, activation: await current() };
    },

    async expectPayment(): Promise<{ buyUrl: string | null }> {
      fetching.fastUntil = new Date(now().getTime() + FAST_FOR);
      const view = await current();
      if (!view.buyUrl || !view.customerId) return { buyUrl: view.buyUrl };
      return {
        buyUrl:
          (await signedBuyUrl(view.customerId, view.buyUrl)) ?? view.buyUrl,
      };
    },

    /**
     * "Buy phone answering" (Amgad's test, 15 Dec 2026, #55): the payment page blackark.uk opens for
     * this install's customer on its signed link, and from now the install asks every 20 seconds for
     * 30 minutes, so the add-on unlocks moments after it is paid. blackark.uk charges and switches it
     * on; this only asks.
     *
     * This server follows the signed link itself, so it knows when the payment page could not be
     * made (a price switched off, buying not set up): the person is told so here, with Help & support,
     * instead of a bare error page in the browser. Only a checkout page is handed to the browser.
     */
    async buyPhoneAddon(): Promise<
      { buyUrl: string } | { status: 409 | 502 | 503; error: string }
    > {
      const view = await current();
      if (
        !view.customerId ||
        !(view.state === "trial" || view.state === "paid")
      )
        return {
          status: 409,
          error:
            "Activate ArkAgent first: phone answering is added to a trial or a licence.",
        };
      if (await this.addonEnabled("phone"))
        return { status: 409, error: "Phone answering is already on." };
      fetching.addonFastUntil = new Date(now().getTime() + FAST_FOR);
      const unreachable = {
        status: 503,
        error:
          "The payment page could not be opened: BlackArk could not be reached. Check the internet connection and try again.",
      } as const;
      const url = await signedBuyUrl(view.customerId, "", true);
      if (!url) return unreachable;
      let page: Response;
      try {
        page = await send(url, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        return unreachable;
      }
      await page.body?.cancel().catch(() => undefined);
      const checkout = page.headers.get("location") ?? "";
      if (
        page.status === 303 &&
        checkout.length <= 2_000 &&
        checkout.startsWith(CHECKOUT_PAGE)
      )
        return { buyUrl: checkout };
      // The only page blackark.uk answers 200 on a signed add-on link: it is already on there.
      if (page.status === 200)
        return { status: 409, error: "Phone answering is already on." };
      console.error(
        JSON.stringify({
          type: "phone-addon-checkout-refused",
          status: page.status,
        }),
      );
      return {
        status: 502,
        error:
          "The payment page could not be opened: BlackArk could not start the payment, and nothing was charged. Try again later, or write to us in Help & support.",
      };
    },

    /**
     * Asks for the key when `keyFetchDue` says so: on start-up, every few minutes while on a trial
     * or waiting on Activate, every 20 seconds after the buy page opens, daily once paid. Returns the
     * stop function.
     */
    checkIn,

    checkInDue,

    /** Soon after start, then hourly it looks whether the daily check-in is due. Returns the stop. */
    startCheckIns(): () => void {
      let stopped = false;
      let running = false;
      const tick = async () => {
        if (stopped || running) return;
        running = true;
        try {
          if (await checkInDue()) await checkIn();
        } catch (error) {
          console.error(
            JSON.stringify({
              type: "activation-check-in-failed",
              error: String(error),
            }),
          );
        } finally {
          running = false;
        }
      };
      const first = setTimeout(tick, 30_000);
      const every = setInterval(tick, 60 * MINUTE);
      first.unref?.();
      every.unref?.();
      return () => {
        stopped = true;
        clearTimeout(first);
        clearInterval(every);
      };
    },

    startKeyFetch(): () => Promise<void> {
      let stopped = false;
      let running: Promise<void> | null = null;
      const look = async () => {
        try {
          const row = await load();
          const license = row?.kind === "license" ? row : undefined;
          const paid = (await current()).state === "paid";
          const due = keyFetchDue({
            paid,
            lastAttemptAt: fetching.lastAttemptAt,
            lastRenewAt: license?.lastRenewAt ?? null,
            failed: license
              ? license.lastRenewError !== null
              : fetching.lastError !== null,
            fastUntil: fetching.fastUntil,
            addonFastUntil: fetching.addonFastUntil,
            now: now(),
          });
          if (due) await fetchKey();
        } catch (error) {
          console.error(
            JSON.stringify({
              type: "license-fetch-failed",
              error: String(error),
            }),
          );
        }
      };
      const tick = () => {
        if (stopped || running) return;
        running = look().finally(() => {
          running = null;
        });
      };
      const every = setInterval(tick, options.tickMs ?? FAST_EVERY);
      every.unref?.();
      // Soon after start, not at once: the server is still opening everything else.
      const first = setTimeout(tick, options.tickMs ?? 5_000);
      first.unref?.();
      // Stopped means finished too: a look already under way may still be saving the key it fetched.
      return async () => {
        stopped = true;
        clearTimeout(first);
        clearInterval(every);
        await running;
      };
    },
  };
}
