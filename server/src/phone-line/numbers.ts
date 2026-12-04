/**
 * More phone numbers, bought in the app (Amgad, 4 Dec 2026, for Eurodiagnosi's call centre).
 *
 * WHAT IS SENT. To blackark.uk/checkin/phone/numbers/, and only this: the customer id, this install's
 * random id and BlackArk's own proof of it (trial/install-proof.ts), exactly as for Ark Private Server.
 *
 * WHAT COMES BACK. The monthly price of one more number, the address of BlackArk's buy page for it,
 * and each number this customer ordered: being set up by BlackArk, ready or cancelled. A ready number
 * carries the number and the line token BlackArk's relay printed for it. The token is kept only in
 * memory here and never sent to a browser: `setUp` gives it to the phone line, which seals it in the
 * vault like a token typed in by hand.
 *
 * Buying happens on BlackArk's page in the person's browser (Stripe Checkout); this file never sees a
 * card or an amount being charged.
 */
import type { Database } from "../db/client";
import { installIdentity } from "../trial/install-proof";
import type { PhoneLineInput, PhoneLineView } from "./service";

export const DEFAULT_NUMBERS_URL = "https://blackark.uk/checkin/phone/numbers/";
const FRESH_MS = 60_000;

export type NumberStatus = "setting_up" | "ready" | "cancelled";

type Order = {
  id: string;
  status: NumberStatus;
  number: string | null;
  orderedAt: string;
  paidUntil: string | null;
  readyAt: string | null;
  lineToken: string | null;
  /** Ready, but answered by another computer of this customer: no token comes here (N1). */
  elsewhere: boolean;
};

type Answer = { monthlyCents: number | null; buyUrl: string; numbers: Order[] };

/** An order as the app may show it: no token, ever. */
export type NumberView = {
  id: string;
  status: NumberStatus;
  number: string | null;
  orderedAt: string;
  readyAt: string | null;
  /** The line set up here from this number, or null while it is not. */
  lineId: string | null;
  /** Another computer of this customer answers it, so it cannot be set up here. */
  elsewhere: boolean;
};

export type PhoneNumbersView = {
  /** Whether this install can ask BlackArk at all: activated, or on a trial. */
  available: boolean;
  monthlyCents: number | null;
  buyUrl: string | null;
  numbers: NumberView[];
  error: string | null;
};

export class PhoneNumberNotReadyError extends Error {}

const text = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.length > 0 && value.length <= max
    ? value
    : null;

/**
 * BlackArk's answer, or null when it is not one; orders that are not well formed are left out. With
 * `expect`, the buy link must be this customer's page on BlackArk's own host (Security Engineer,
 * 4 Dec 2026), as for the licence's buy link.
 */
export function readNumbersAnswer(
  body: unknown,
  expect?: { host: string; customerId: string },
): Answer | null {
  if (!body || typeof body !== "object") return null;
  const raw = body as Record<string, unknown>;
  const buyUrl = text(raw.buyUrl, 400);
  if (!buyUrl?.startsWith("https://") || !Array.isArray(raw.numbers))
    return null;
  if (expect) {
    let link: URL;
    try {
      link = new URL(buyUrl);
    } catch {
      return null;
    }
    if (
      link.host !== expect.host ||
      link.searchParams.get("customer") !== expect.customerId
    )
      return null;
  }
  const cents = raw.monthlyCents;
  const numbers: Order[] = [];
  for (const one of raw.numbers.slice(0, 50)) {
    if (!one || typeof one !== "object") continue;
    const o = one as Record<string, unknown>;
    const id = text(o.id, 32);
    const status = o.status;
    const orderedAt = text(o.orderedAt, 40);
    if (
      !id ||
      !/^[0-9a-f]{16}$/.test(id) ||
      (status !== "setting_up" &&
        status !== "ready" &&
        status !== "cancelled") ||
      !orderedAt
    )
      continue;
    const number = text(o.number, 20);
    const lineToken = text(o.lineToken, 200);
    numbers.push({
      id,
      status,
      number: number && /^\+[1-9][0-9]{6,14}$/.test(number) ? number : null,
      orderedAt,
      paidUntil: text(o.paidUntil, 40),
      readyAt: text(o.readyAt, 40),
      lineToken:
        status === "ready" && lineToken && lineToken.length >= 20
          ? lineToken
          : null,
      elsewhere: status === "ready" && o.elsewhere === true,
    });
  }
  return {
    monthlyCents:
      typeof cents === "number" && Number.isInteger(cents) && cents > 0
        ? cents
        : null,
    buyUrl,
    numbers,
  };
}

type Lines = {
  lines: () => Promise<(PhoneLineView & { orderId?: string | null })[]>;
  add: (
    actorUserId: string,
    input: PhoneLineInput,
    orderId?: string,
  ) => Promise<PhoneLineView>;
  save: (
    actorUserId: string,
    input: PhoneLineInput,
    lineId?: string,
  ) => Promise<PhoneLineView>;
};

export function createPhoneNumberService(
  database: Database,
  dependencies: {
    phoneLine: Lines;
    version: string;
    url?: string;
    send?: typeof fetch;
    now?: () => number;
  },
) {
  const url = dependencies.url ?? DEFAULT_NUMBERS_URL;
  const send = dependencies.send ?? fetch;
  const now = dependencies.now ?? Date.now;
  let cached: { at: number; answer: Answer } | null = null;
  let lastError: string | null = null;

  /**
   * BlackArk's answer, at most a minute old unless `fresh`; null when it cannot be asked. `take` only
   * when the administrator sets a number up: it binds the number to this install and is the only
   * answer that carries a token, which is never cached (Security Engineer, 4 Dec 2026).
   */
  async function ask(fresh = false, take = false): Promise<Answer | null> {
    if (!take && !fresh && cached && now() - cached.at < FRESH_MS)
      return cached.answer;
    const who = await installIdentity(database);
    if (!who) return null;
    try {
      const response = await send(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          customerId: who.customerId,
          installId: who.installId,
          version: dependencies.version,
          proof: who.proof,
          ...(take ? { take: true } : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        lastError =
          response.status === 403
            ? "BlackArk did not recognise this install. Activate ArkAgent first."
            : "BlackArk could not be reached. Try again in a few minutes.";
        return cached?.answer ?? null;
      }
      const answer = readNumbersAnswer(
        await response.json().catch(() => null),
        { host: new URL(url).host, customerId: who.customerId },
      );
      if (!answer) {
        lastError = "BlackArk's answer could not be read. Try again later.";
        return cached?.answer ?? null;
      }
      if (!take) cached = { at: now(), answer };
      lastError = null;
      return answer;
    } catch {
      lastError = "BlackArk could not be reached. Try again in a few minutes.";
      return cached?.answer ?? null;
    }
  }

  async function lineFor(orderId: string) {
    return (await dependencies.phoneLine.lines()).find(
      (line) => line.orderId === orderId,
    );
  }

  return {
    async view(): Promise<PhoneNumbersView> {
      const available = (await installIdentity(database)) !== null;
      const answer = available ? await ask() : null;
      const lines = available ? await dependencies.phoneLine.lines() : [];
      return {
        available,
        monthlyCents: answer?.monthlyCents ?? null,
        buyUrl: answer?.buyUrl ?? null,
        numbers: (answer?.numbers ?? []).map((order) => ({
          id: order.id,
          status: order.status,
          number: order.status === "ready" ? order.number : null,
          orderedAt: order.orderedAt,
          readyAt: order.readyAt,
          lineId: lines.find((line) => line.orderId === order.id)?.id ?? null,
          elsewhere: order.elsewhere,
        })),
        error: available ? lastError : null,
      };
    },

    /**
     * Makes a ready number a line here, answered by the employees chosen, or brings the line already
     * made from it up to date. Asks BlackArk afresh, taking the number for this install, so a token is
     * never taken from an older answer.
     */
    async setUp(
      actorUserId: string,
      orderId: string,
      input: PhoneLineInput,
    ): Promise<PhoneLineView> {
      const order = (await ask(true, true))?.numbers.find(
        (one) => one.id === orderId,
      );
      if (order?.status === "ready" && order.elsewhere) {
        throw new PhoneNumberNotReadyError(
          "This number is answered by another computer of your business. Set it up there.",
        );
      }
      if (order?.status !== "ready" || !order.lineToken) {
        throw new PhoneNumberNotReadyError(
          "This number is not ready yet. BlackArk sets it up within 1 working day of payment.",
        );
      }
      const value = {
        ...input,
        name: input.name?.trim() || order.number || "",
        lineToken: order.lineToken,
      };
      const existing = await lineFor(orderId);
      return existing
        ? dependencies.phoneLine.save(actorUserId, value, existing.id)
        : dependencies.phoneLine.add(actorUserId, value, orderId);
    },
  };
}

export type PhoneNumberService = ReturnType<typeof createPhoneNumberService>;
