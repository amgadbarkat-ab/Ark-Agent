/**
 * Made-up data for the tests and for running the board locally (`bun dev.ts`). Every customer id
 * is invented (demo-…); nothing here is a real customer.
 */
import type {
  CheckinExport,
  CheckinSource,
  HealthSource,
  IssueSource,
  RelayLine,
  RelayLinesSource,
  SignerRecord,
  SignerSource,
  Sources,
  WorkItem,
} from "./sources";
import type { BillingSnapshot, BillingSource } from "./stripe";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export function demoExport(now: number): CheckinExport {
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const ahead = (ms: number) => new Date(now + ms).toISOString();
  return {
    v: 1,
    generatedAt: new Date(now).toISOString(),
    installs: [
      {
        customerId: "demo-bakery",
        installId: "aaaa1111-0000-4000-8000-000000000001",
        version: "0.1.48",
        status: "trial",
        daysLeft: 20,
        endsAt: ahead(20 * DAY),
        employees: 3,
        verified: true,
        firstSeen: ago(10 * DAY),
        lastSeen: ago(1 * HOUR),
        checkins: 10,
        people: 4,
        activePeople7d: 3,
        conversations7d: 27,
        phoneLine: false,
        os: "windows",
      },
      {
        customerId: "demo-clinic",
        installId: "bbbb2222-0000-4000-8000-000000000002",
        version: "0.1.47",
        status: "trial",
        daysLeft: 5,
        endsAt: ahead(5 * DAY),
        employees: 6,
        verified: true,
        firstSeen: ago(25 * DAY),
        lastSeen: ago(3 * HOUR),
        checkins: 25,
        licenceKey: "new",
      },
      {
        customerId: "demo-clinic",
        installId: "bbbb3333-0000-4000-8000-000000000003",
        version: "0.1.45",
        status: "trial",
        daysLeft: 8,
        endsAt: ahead(8 * DAY),
        employees: 6,
        verified: false,
        firstSeen: ago(22 * DAY),
        lastSeen: ago(3 * DAY),
        checkins: 18,
      },
      {
        customerId: "demo-shop",
        installId: "cccc4444-0000-4000-8000-000000000004",
        version: "0.1.48",
        status: "paid",
        daysLeft: 0,
        endsAt: null,
        employees: null,
        verified: true,
        firstSeen: ago(60 * DAY),
        lastSeen: ago(2 * HOUR),
        checkins: 58,
        // Still holding a licence blackark.uk signed with its old key (17 Dec 2026).
        licenceKey: "old",
      },
      {
        customerId: "demo-garage",
        installId: "dddd5555-0000-4000-8000-000000000005",
        version: "0.1.40",
        status: "ended",
        daysLeft: 0,
        endsAt: ago(9 * DAY),
        employees: 2,
        verified: true,
        firstSeen: ago(40 * DAY),
        lastSeen: ago(10 * DAY),
        checkins: 30,
        // On the old key too, but not seen for 10 days: not counted as active.
        licenceKey: "old",
      },
      {
        customerId: "demo-taverna",
        installId: "eeee6666-0000-4000-8000-000000000006",
        version: "0.1.48",
        status: "trial",
        daysLeft: 2,
        endsAt: ahead(2 * DAY),
        employees: 4,
        verified: true,
        firstSeen: ago(28 * DAY),
        lastSeen: ago(5 * HOUR),
        checkins: 27,
      },
    ],
    licences: [
      {
        customerId: "demo-shop",
        plan: "team",
        seats: 1,
        addons: ["phone"],
        status: "active",
        periodEnd: ahead(20 * DAY),
        validUntil: ahead(27 * DAY),
        updatedAt: ago(10 * DAY),
      },
      {
        customerId: "demo-taverna",
        plan: "team",
        seats: 2,
        addons: ["phone"],
        status: "active",
        periodEnd: ahead(25 * DAY),
        validUntil: ahead(32 * DAY),
        updatedAt: ago(5 * DAY),
      },
    ],
    phone: [
      {
        customerId: "demo-shop",
        balanceMils: 23400,
        state: "ok",
        autoTopup: false,
        updatedAt: ago(1 * DAY),
      },
      {
        customerId: "demo-taverna",
        balanceMils: 5000,
        state: "low",
        autoTopup: true,
        updatedAt: ago(4 * HOUR),
      },
    ],
    ledger: [
      {
        customerId: "demo-shop",
        kind: "block",
        minutes: 300,
        mils: 23400,
        writtenOffMils: 0,
        at: ago(10 * DAY),
      },
      {
        customerId: "demo-taverna",
        kind: "incoming",
        minutes: 3,
        mils: -234,
        writtenOffMils: 0,
        at: ago(4 * HOUR),
      },
      {
        customerId: "demo-taverna",
        kind: "mobile",
        minutes: 2,
        mils: -200,
        writtenOffMils: 78,
        at: ago(4 * HOUR + 60_000),
      },
    ],
  };
}

export function demoIssues(now: number): WorkItem[] {
  const ago = (ms: number) => new Date(now - ms).toISOString();
  return [
    {
      number: 149,
      title: "ArkAgent Control Board",
      kind: "issue",
      state: "open",
      labels: ["board"],
      url: "https://github.example/demo/issues/149",
      updatedAt: ago(2 * HOUR),
    },
    {
      number: 150,
      title: "Phone relay: <script>alert(1)</script> in a title",
      kind: "pr",
      state: "merged",
      labels: ["phone", "fix"],
      url: "https://github.example/demo/pull/150",
      updatedAt: ago(1 * DAY),
    },
    {
      number: 151,
      title: "Greek date on the key page",
      kind: "issue",
      state: "closed",
      labels: [],
      url: "https://github.example/demo/issues/151",
      updatedAt: ago(3 * DAY),
    },
  ];
}

/** What the read-only Stripe source would return, made up. */
export function demoBilling(now: number): BillingSnapshot {
  const ahead = (ms: number) => new Date(now + ms).toISOString();
  const ago = (ms: number) => new Date(now - ms).toISOString();
  return {
    subscriptions: [
      {
        id: "sub_demo_shop",
        customerId: "demo-shop",
        status: "active",
        cancelAtPeriodEnd: false,
        currentPeriodEnd: ahead(20 * DAY),
        amountCents: 4900,
        currency: "EUR",
        interval: "month",
      },
      {
        id: "sub_demo_taverna",
        customerId: "demo-taverna",
        status: "past_due",
        cancelAtPeriodEnd: false,
        currentPeriodEnd: ahead(25 * DAY),
        amountCents: 9800,
        currency: "EUR",
        interval: "month",
      },
      {
        id: "sub_demo_old",
        customerId: "stripe-cus_DEMO1",
        status: "active",
        cancelAtPeriodEnd: true,
        currentPeriodEnd: ahead(3 * DAY),
        amountCents: 4900,
        currency: "EUR",
        interval: "month",
      },
    ],
    failed: [
      {
        invoiceId: "in_demo_1",
        customerId: "demo-taverna",
        amountDueCents: 9800,
        currency: "EUR",
        attempts: 2,
        nextAttempt: ahead(2 * DAY),
        at: ago(3 * DAY),
      },
    ],
  };
}

/**
 * The relay's lines (GET /board/lines): one on each carrier; demo-newcomer is billed but not (yet) a
 * customer the board has heard of.
 */
export function demoSignings(now: number): SignerRecord {
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const ahead = (ms: number) => new Date(now + ms).toISOString();
  const row = {
    subscription: null,
    plan: "team",
    seats: 2,
    maxAgents: 5,
    addons: [] as string[],
    actor: null,
    reason: null,
    why: null,
  };
  return {
    publicKey: "c2lnbmVyLXB1YmxpYy1rZXktZm9yLXRoZS1ib2FyZC0=",
    licences: [
      {
        ...row,
        at: ago(1 * HOUR),
        path: "stripe",
        customer: "demo-shop",
        subscription: "sub_demoShop",
        addons: ["phone"],
        validUntil: ahead(37 * DAY),
        outcome: "signed",
      },
      {
        ...row,
        at: ago(2 * HOUR),
        path: "admin",
        customer: "demo-clinic",
        plan: "enterprise",
        seats: 3,
        maxAgents: null,
        validUntil: ahead(60 * DAY),
        actor: "board:amgad",
        reason: "Granted on the Control Board.",
        outcome: "signed",
      },
      {
        ...row,
        at: ago(3 * HOUR),
        path: "stripe",
        customer: "demo-garage",
        subscription: "sub_demoGarage",
        validUntil: null,
        outcome: "refused",
        why: "The subscription is canceled.",
      },
    ],
    routine: [
      {
        customer: "demo-shop",
        kind: "confirm",
        signed: 24,
        refused: 0,
        lastAt: ago(20 * 60_000),
      },
    ],
  };
}

export function demoLines(): RelayLine[] {
  const line = (
    name: string,
    number: string,
    provider: string,
    billed: string | null,
    fallback: boolean,
    sipDomain: string | null = null,
  ): RelayLine => ({ name, number, provider, sipDomain, billed, fallback });
  return [
    line("demo-shop", "+302101234567", "twilio", "demo-shop", true),
    line(
      "demo-taverna",
      "+302107654321",
      "telnyx",
      "demo-taverna",
      false,
      "blackark.sip.twilio.com",
    ),
    line("demo-newcomer", "+302109990001", "vonage", "demo-newcomer", true),
    line("spare-signalwire", "+302109990002", "signalwire", null, false),
    line("spare-plivo", "+302109990003", "plivo", null, false),
  ];
}

export type StandIns = Sources & {
  /** Switches for the tests: make a source fail, or answer again. */
  checkinsDown: boolean;
  relayDown: boolean;
  /** The relay's lines: off as on a board with no RELAY_BOARD_TOKEN, or failing. */
  relayLinesConnected: boolean;
  relayLinesDown: boolean;
  /** The licence signer's record: off as on a board with no SIGNER_BOARD_TOKEN, or failing. */
  signerConnected: boolean;
  signerDown: boolean;
  githubConnected: boolean;
  /** Off by default, as on a board with no Stripe key yet. */
  stripeConnected: boolean;
  checkinCalls: number;
  /** How long ago blackark.uk made the export it answers with (0: just now). */
  exportAgeMs: number;
  /** Payment work that stopped half-way at blackark.uk, as the export counts it. */
  unfinished: { stripeEvents: number; topups: number };
  /** The day's emails with a password code; absent, as from an older blackark.uk. */
  passwordMails?: CheckinExport["passwordMails"];
  /** The day's emails that were not sent; absent, as from an older blackark.uk. */
  mailFailures?: CheckinExport["mailFailures"];
};

export function standIns(now: () => number): StandIns {
  const state: Omit<
    StandIns,
    "checkins" | "relay" | "relayLines" | "signings" | "issues" | "billing"
  > = {
    checkinsDown: false,
    relayDown: false,
    relayLinesConnected: true,
    relayLinesDown: false,
    signerConnected: true,
    signerDown: false,
    githubConnected: true,
    stripeConnected: false,
    checkinCalls: 0,
    exportAgeMs: 0,
    unfinished: { stripeEvents: 0, topups: 0 },
  };
  const checkins: CheckinSource = {
    async load() {
      state.checkinCalls += 1;
      if (state.checkinsDown)
        throw new Error("The check-in export answered 503.");
      const data = {
        ...demoExport(now()),
        unfinished: state.unfinished,
        ...(state.passwordMails ? { passwordMails: state.passwordMails } : {}),
        ...(state.mailFailures ? { mailFailures: state.mailFailures } : {}),
      };
      return state.exportAgeMs
        ? {
            ...data,
            generatedAt: new Date(now() - state.exportAgeMs).toISOString(),
          }
        : data;
    },
  };
  const relay: HealthSource = {
    async check() {
      return state.relayDown
        ? { up: false, detail: "unreachable" }
        : { up: true, detail: "ok", ms: 12 };
    },
  };
  const relayLines: RelayLinesSource = {
    async list() {
      if (state.relayLinesDown)
        throw new Error("The relay's lines answered 502.");
      return state.relayLinesConnected ? demoLines() : null;
    },
  };
  const signings: SignerSource = {
    async list() {
      if (state.signerDown) throw new Error("The licence signer answered 502.");
      return state.signerConnected ? demoSignings(now()) : null;
    },
  };
  const issues: IssueSource = {
    async list() {
      return state.githubConnected ? demoIssues(now()) : null;
    },
  };
  const billing: BillingSource = {
    async snapshot() {
      return state.stripeConnected ? demoBilling(now()) : null;
    },
    async health() {
      return state.stripeConnected
        ? { up: true, detail: "ok", ms: 40 }
        : { up: null, detail: "not connected" };
    },
  };
  return Object.assign(state, {
    checkins,
    relay,
    relayLines,
    signings,
    issues,
    billing,
  });
}
