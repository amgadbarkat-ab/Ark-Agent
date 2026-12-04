import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createDatabase } from "../src/db/client";
import { activationState, trialState } from "../src/db/schema";
import {
  createPhoneNumberService,
  readNumbersAnswer,
} from "../src/phone-line/numbers";
import type { PhoneLineInput, PhoneLineView } from "../src/phone-line/service";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

/**
 * More phone numbers bought in the app (Amgad, 4 Dec 2026, for Eurodiagnosi's call centre): what the
 * app sends BlackArk, what it shows, and how a number BlackArk has set up becomes a line here with
 * the token BlackArk attached, which never reaches a browser.
 */
const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const INSTALL = "7e8f9001-0000-4000-8000-0000000000e1";
const TOKEN = "line-token-for-the-new-number-000001";
const BUY =
  "https://blackark.example/checkin/buy/?customer=demo-shop&e=1&t=x&number=1";
const SETTING_UP = {
  id: "0123456789abcdef",
  status: "setting_up",
  number: null,
  orderedAt: "2026-12-04T10:00:00+00:00",
  paidUntil: "2027-01-04T10:00:00+00:00",
  readyAt: null,
  lineToken: null,
};
const READY = {
  ...SETTING_UP,
  status: "ready",
  number: "+302100000099",
  readyAt: "2026-12-05T09:00:00+00:00",
  lineToken: TOKEN,
};

async function clear() {
  await database.delete(activationState);
  await database.delete(trialState);
}
beforeEach(clear);
afterAll(async () => {
  await clear();
  await database.$client.close();
});

async function activate() {
  await database.insert(activationState).values({
    id: "install",
    kind: "license",
    customerId: "demo-shop",
    installId: INSTALL,
    payload: "payload-of-the-licence-key",
    signature: "signature-of-the-licence-key",
    nonce: "nonce-of-the-licence-key",
    planId: "team",
    validUntil: new Date("2027-12-31T00:00:00Z"),
    issuedAt: new Date("2026-11-19T00:00:00Z"),
  } as typeof activationState.$inferInsert);
}

const input = (overrides: Partial<PhoneLineInput> = {}): PhoneLineInput => ({
  relayUrl: "https://blackark-phone.blackark.workers.dev",
  name: "Results",
  agentId: "agent-maria",
  agentIds: ["agent-maria"],
  speechModel: "gpt-realtime",
  voice: "marin",
  greeting: "Αποτελέσματα, καλημέρα σας.",
  hours: null,
  enabled: true,
  ...overrides,
});

function harness(numbers: unknown[]) {
  const sent: Record<string, unknown>[] = [];
  const lines: (PhoneLineView & { orderId: string | null })[] = [];
  const calls: { kind: string; input: PhoneLineInput; id?: string }[] = [];
  const asView = (id: string, value: PhoneLineInput, orderId: string | null) =>
    ({
      id,
      name: value.name ?? "",
      relayUrl: value.relayUrl,
      agentId: value.agentId,
      agentIds: value.agentIds ?? [value.agentId],
      speechModel: value.speechModel,
      voice: value.voice,
      greeting: value.greeting,
      hours: value.hours,
      enabled: value.enabled,
      status: "connecting",
      problem: null,
      balance: null,
      orderId,
    }) as PhoneLineView & { orderId: string | null };
  const service = createPhoneNumberService(database, {
    phoneLine: {
      lines: async () => lines,
      add: async (_actor, value, orderId) => {
        calls.push({ kind: "add", input: value });
        const line = asView(
          `line-${lines.length}0000000`,
          value,
          orderId ?? null,
        );
        lines.push(line);
        return line;
      },
      save: async (_actor, value, id) => {
        calls.push({ kind: "save", input: value, id });
        return asView(id ?? "line", value, null);
      },
    },
    version: "0.1.65",
    url: "https://blackark.example/checkin/phone/numbers/",
    now: () => 0,
    send: (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return Response.json({ monthlyCents: 500, buyUrl: BUY, numbers });
    }) as unknown as typeof fetch,
  });
  return { service, sent, calls, lines };
}

describe("more phone numbers, bought in the app (Amgad, 4 Dec)", () => {
  test("without activation nothing is asked, and nothing is offered", async () => {
    const { service, sent } = harness([]);
    const view = await service.view();
    expect(view).toMatchObject({ available: false, numbers: [], buyUrl: null });
    expect(sent).toEqual([]);
  });

  test("BlackArk is sent only who this install is, and the app sees the price, the buy link and the orders", async () => {
    await activate();
    const { service, sent } = harness([SETTING_UP]);
    const view = await service.view();
    expect(sent[0]).toEqual({
      customerId: "demo-shop",
      installId: INSTALL,
      version: "0.1.65",
      proof: {
        kind: "code",
        payload: "payload-of-the-licence-key",
        signature: "signature-of-the-licence-key",
      },
    });
    expect(view).toMatchObject({
      available: true,
      monthlyCents: 500,
      buyUrl: BUY,
      numbers: [{ id: SETTING_UP.id, status: "setting_up", lineId: null }],
    });
  });

  test("a number still being set up cannot be set up here", async () => {
    await activate();
    const { service } = harness([SETTING_UP]);
    await expect(
      service.setUp("admin", SETTING_UP.id, input()),
    ).rejects.toThrow("not ready");
  });

  test("a ready number becomes a line with BlackArk's token, which never comes back out", async () => {
    await activate();
    const { service, calls, sent } = harness([READY]);
    const line = await service.setUp("admin", READY.id, input({ name: "" }));
    expect(calls[0]).toMatchObject({
      kind: "add",
      input: { lineToken: TOKEN, name: "+302100000099" },
    });
    expect(JSON.stringify(line)).not.toContain(TOKEN);
    // Only setting a number up takes it for this install; showing the list never does.
    expect(sent.at(-1)).toMatchObject({ take: true });
    const view = await service.view();
    expect(JSON.stringify(view)).not.toContain(TOKEN);
    expect(sent.at(-1)).not.toHaveProperty("take");
    expect(view.numbers[0]).toMatchObject({
      number: "+302100000099",
      status: "ready",
      lineId: line.id,
    });
    // Set up again (BlackArk changed the token, say): the same line is brought up to date.
    await service.setUp("admin", READY.id, input());
    expect(calls[1]).toMatchObject({
      kind: "save",
      id: line.id,
      input: { lineToken: TOKEN },
    });
  });

  test("a number another computer of this customer answers is shown, and cannot be set up here", async () => {
    await activate();
    const { service } = harness([
      { ...READY, lineToken: null, elsewhere: true },
    ]);
    const view = await service.view();
    expect(view.numbers[0]).toMatchObject({ status: "ready", elsewhere: true });
    await expect(service.setUp("admin", READY.id, input())).rejects.toThrow(
      "another computer",
    );
  });

  test("a buy link that is not this customer's page on BlackArk's own host is not offered", async () => {
    await activate();
    for (const buyUrl of [
      "https://blackark.example/checkin/buy/?customer=demo-clinic&number=1",
      "https://evil.example/checkin/buy/?customer=demo-shop&number=1",
    ]) {
      const { service } = harness([]);
      const view = await (async () => {
        const local = createPhoneNumberService(database, {
          phoneLine: {
            lines: async () => [],
            add: async () => {
              throw new Error("not here");
            },
            save: async () => {
              throw new Error("not here");
            },
          },
          version: "0.1.65",
          url: "https://blackark.example/checkin/phone/numbers/",
          now: () => 0,
          send: (async () =>
            Response.json({
              monthlyCents: 500,
              buyUrl,
              numbers: [],
            })) as unknown as typeof fetch,
        });
        void service;
        return local.view();
      })();
      expect(view.buyUrl).toBeNull();
    }
  });

  test("an answer that is not BlackArk's shape, or a buy link that is not https, is not used", () => {
    expect(readNumbersAnswer(null)).toBeNull();
    expect(
      readNumbersAnswer({ monthlyCents: 500, buyUrl: "http://x", numbers: [] }),
    ).toBeNull();
    expect(
      readNumbersAnswer({
        monthlyCents: 500,
        buyUrl: BUY,
        numbers: [{ ...READY, status: "stolen" }],
      })?.numbers,
    ).toEqual([]);
    expect(
      readNumbersAnswer({ monthlyCents: 500, buyUrl: BUY, numbers: [READY] })
        ?.numbers[0]?.lineToken,
    ).toBe(TOKEN);
  });
});

void eq;
