import { afterEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { disableAccount, findAccount, resetAccount } from "./accounts";
import { readAudit } from "./audit";
import { type CustomerDetail, manageExtension } from "./manage";
import { looksLike } from "./request-links";
import { Browser, START, type TestBoard, testBoard } from "./test-helpers";

/**
 * Request links (Amgad, 27 Dec 2026): somebody without access writes a link, a named person opens it,
 * signs in and approves with their passkey, and the board does that one thing once. blackark.uk is a
 * fake that keeps its own record, so that what was done shows in what is read next.
 */
const SECRET = "board-secret-for-tests-0123456789abcdef0";
const BLACKARK = "https://blackark.example/checkin/board/";
const DAY = 86_400_000;
/** START is 18 Nov 2026. */
const day = (n: number) => new Date(START + n * DAY).toISOString().slice(0, 10);

type Licence = CustomerDetail["licences"][number];
const licence = (over: Partial<Licence> = {}): Licence => ({
  subscriptionId: "board_1",
  stripeCustomer: null,
  plan: "team",
  seats: 1,
  maxAgents: 20,
  addons: [],
  status: "active",
  held: 0,
  periodEnd: `${day(10)}T23:59:59+02:00`,
  validUntil: null,
  keySigned: true,
  ...over,
});

let current: TestBoard | null = null;
afterEach(() => {
  current?.cleanup();
  current = null;
});

async function setup(
  options: { licences?: Licence[]; approver?: boolean; role?: "owner" } = {},
) {
  const record: CustomerDetail = {
    customerId: "demo-shop",
    licences: options.licences ?? [licence()],
    phone: null,
    ledger: [],
    numbers: [],
    servers: [],
    support: [],
    subprofiles: {
      subscriptionId: null,
      paid: 0,
      status: "none",
      free: 0,
      freeSetHere: null,
    },
    boundInstall: null,
    trials: [],
  };
  const calls: Record<string, unknown>[] = [];
  const answers: {
    lost: boolean;
    paused: boolean;
    wait: Promise<void> | null;
    /** Holds back the next answer to a reading of the customer, as it was when it was asked for. */
    slowRead: Promise<void> | null;
  } = { lost: false, paused: false, wait: null, slowRead: null };
  const t = await testBoard((sql) => [
    manageExtension({
      sql,
      blackark: { url: BLACKARK, secret: SECRET },
      stripe: null,
      fetch: (async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        let answer: Record<string, unknown> = { ok: true };
        if (body.action === "customer")
          answer =
            body.customerId === "demo-shop"
              ? { ...record }
              : { ...record, customerId: body.customerId, licences: [] };
        else {
          calls.push(body);
          await answers.wait;
          if (answers.paused)
            return new Response('{"error":"Updating.","paused":true}', {
              status: 503,
            });
          if (body.action === "licence.extend")
            record.licences = record.licences.map((one) =>
              one.subscriptionId === body.subscriptionId
                ? { ...one, periodEnd: String(body.until) }
                : one,
            );
          if (body.action === "licence.issue")
            record.licences = [
              ...record.licences,
              licence({
                subscriptionId: "board_new",
                periodEnd: String(body.until),
              }),
            ];
          if (answers.lost) return new Response("", { status: 502 });
        }
        const text = JSON.stringify(answer);
        if (body.action === "customer" && answers.slowRead) {
          const slow = answers.slowRead;
          answers.slowRead = null;
          await slow;
        }
        const nonce = new Headers(init.headers).get("x-ark-nonce");
        const time = "1";
        return new Response(text, {
          headers: {
            "x-ark-time": time,
            "x-ark-signature": createHmac("sha256", SECRET)
              .update(`${time}.${nonce}.${text}`)
              .digest("hex"),
          },
        });
      }) as unknown as typeof fetch,
    }),
  ]);
  current = t;
  await t.addAccount("amgad", "owner");
  const browser = t.browser();
  await browser.signIn("amgad", t.code("amgad"));
  if (options.approver !== false) await mark(browser, "amgad", "on");
  return { t, browser, record, calls, answers };
}

async function mark(browser: Browser, username: string, value: "on" | "off") {
  const page = await browser.get("/requests");
  return browser.post("/requests", {
    csrf: Browser.csrfFrom(page.text),
    username,
    value,
  });
}

const link = (fields: Record<string, string>) =>
  `/request?${new URLSearchParams({ customer: "demo-shop", why: "Trial runs on", ...fields })}`;
const EXTEND = { do: "extend", until: day(20) };

/** The approval form's hidden fields and where its passkey is asked for. */
function formOf(page: string) {
  const form = /<form method="post" action="\/request"[\s\S]*?<\/form>/.exec(
    page,
  )?.[0];
  if (!form) return null;
  const fields: Record<string, string> = {};
  for (const [, name, value] of form.matchAll(
    /<input type="hidden" name="([^"]+)" value="([^"]*)"/g,
  ))
    fields[name as string] = (value as string)
      .replaceAll("&amp;", "&")
      .replaceAll("&#39;", "'")
      .replaceAll("&quot;", '"');
  const options = /data-passkey="([^"]+)"/
    .exec(form)?.[1]
    ?.replaceAll("&amp;", "&");
  return { fields, options: options as string };
}

async function approve(
  t: TestBoard,
  browser: Browser,
  page: string,
  change: {
    fields?: Record<string, string>;
    options?: string;
    touch?: boolean;
  } = {},
) {
  const form = formOf(page);
  if (!form) throw new Error("no approval form on the page");
  const { csrf, ...fields } = form.fields;
  const key = t.authenticators.get("amgad");
  if (!key) throw new Error("no passkey");
  const keep = Object.fromEntries(
    Object.entries(fields).filter(
      ([name]) =>
        ![
          "challengeId",
          "credentialId",
          "clientDataJSON",
          "authenticatorData",
          "signature",
          "attestationObject",
        ].includes(name),
    ),
  );
  return browser.passkeyForm(
    change.options ?? form.options,
    "/request",
    csrf as string,
    (publicKey) => key.signIn(publicKey, { touch: change.touch }),
    { ...keep, ...change.fields },
  );
}

describe("a request link", () => {
  test("shows now, after and the reason, and changes nothing until it is approved", async () => {
    const { t, browser, calls } = await setup();
    const page = await browser.get(link(EXTEND));
    expect(page.status).toBe(200);
    expect(page.text).toContain("demo-shop");
    expect(page.text).toContain("28/11/2026");
    expect(page.text).toContain("08/12/2026");
    expect(page.text).toContain("Trial runs on");
    expect(page.text).toContain("written by an AI");
    expect(calls).toEqual([]);
    // The other language shows the same request.
    const greek = /href="(\/lang\?[^"]+)"/.exec(page.text)?.[1] as string;
    expect((await browser.get(greek.replaceAll("&amp;", "&"))).location).toBe(
      link(EXTEND),
    );
    await browser.get("/lang?to=en");

    const done = await approve(t, browser, page.text);
    expect(done.status).toBe(303);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      action: "licence.extend",
      actor: "amgad",
      subscriptionId: "board_1",
      until: `${day(20)}T23:59:59+02:00`,
    });
    const result = await browser.get(done.location as string);
    expect(result.text).toContain(
      "Done: demo-shop, licence extended to 2026-12-08. Approved by amgad,",
    );
    const log = await readAudit(t.sql, 20, 0);
    const row = log.find(
      (one) => one.action === "manage.blackark.licence.extend",
    );
    expect(row).toMatchObject({ outcome: "ok", target: "licence:board_1" });
    expect(row?.detail).toContain("request link");
  });

  test("a second press, and the same link again, do not do it twice", async () => {
    const { t, browser, calls, answers } = await setup({ licences: [] });
    const issue = (customer: string) =>
      link({
        do: "issue",
        customer,
        plan: "team",
        people: "1",
        employees: "20",
        until: day(20),
      });
    const unknown = await browser.get(issue("no-such-shop"));
    expect(unknown.text).toContain("not on the board yet");
    expect(formOf(unknown.text)).toBeNull();

    const open = await browser.get(issue("demo-shop"));
    // Another copy of the same link, in another tab.
    const copy = await browser.get(issue("demo-shop"));
    let answerNow = () => {};
    answers.wait = new Promise((resolve) => {
      answerNow = resolve;
    });
    const first = approve(t, browser, open.text);
    while (calls.length === 0) await Bun.sleep(1);
    // Pressed again while blackark.uk has not answered the first.
    const second = await approve(t, browser, open.text);
    expect(second.status).toBe(303);
    expect((await approve(t, browser, copy.text)).status).toBe(409);
    answerNow();
    expect((await first).location).toBe(second.location);
    expect(calls).toHaveLength(1);
    const later = await browser.get(issue("demo-shop"));
    expect(formOf(later.text)).toBeNull();
    expect(calls[0]).toMatchObject({
      customerId: "demo-shop",
      plan: "team",
      seats: 1,
      maxAgents: 20,
      addons: [],
    });
  });

  test("a second request for the customer waits for the first one's answer", async () => {
    const { t, browser, calls, answers } = await setup();
    const free = (until: string) =>
      link({ do: "free-sub-profiles", count: "2", until });
    const one = await browser.get(free(day(20)));
    const other = await browser.get(free(day(21)));
    let answerNow = () => {};
    answers.wait = new Promise((resolve) => {
      answerNow = resolve;
    });
    const first = approve(t, browser, one.text);
    while (calls.length === 0) await Bun.sleep(1);
    const second = await approve(t, browser, other.text);
    expect(second.status).toBe(409);
    expect(second.text).toContain("has no answer yet");
    answerNow();
    expect((await first).status).toBe(303);
    expect(calls).toHaveLength(1);
  });

  for (const [name, licences, first, second] of [
    [
      "a licence is not made shorter",
      [licence()],
      { do: "extend", until: day(28) },
      { do: "extend", until: day(12) },
    ],
    [
      "a customer does not get two licences",
      [],
      ...[day(8), day(9)].map((until) => ({
        do: "issue",
        plan: "team",
        people: "1",
        employees: "5",
        until,
      })),
    ],
  ] as [string, Licence[], Record<string, string>, Record<string, string>][])
    test(`one approved while another had just read the customer: ${name}`, async () => {
      const { t, browser, calls, answers, record } = await setup({ licences });
      const one = await browser.get(link(first));
      const other = await browser.get(link(second));
      let readNow = () => {};
      answers.slowRead = new Promise((resolve) => {
        readNow = resolve;
      });
      const late = approve(t, browser, other.text);
      while (answers.slowRead) await Bun.sleep(1);
      // Asked, approved and done from beginning to end, while the other waits with old facts.
      expect((await approve(t, browser, one.text)).status).toBe(303);
      readNow();
      expect((await late).status).toBe(409);
      expect(calls).toHaveLength(1);
      expect(record.licences).toHaveLength(1);
      expect(record.licences[0]?.periodEnd).toStartWith(first.until as string);
    });

  test("an hour after the sign-in it still asks once, for this request", async () => {
    const { t, browser, calls } = await setup();
    t.clock.now += 60 * 60_000;
    const page = await browser.get(link(EXTEND));
    const done = await approve(t, browser, page.text);
    expect(done.location).toStartWith("/requests/");
    expect(calls).toHaveLength(1);
  });

  test("the passkey is for this request and these values only", async () => {
    const { t, browser, calls } = await setup();
    const page = await browser.get(link(EXTEND));
    // Another end date than the one that was shown.
    const changed = await approve(t, browser, page.text, {
      fields: { until: day(25) },
    });
    expect(changed.status).toBe(401);
    // A check made on the ordinary confirm page.
    const other = await approve(t, browser, page.text, {
      options: "/confirm/options",
    });
    expect(other.status).toBe(401);
    // And the other way round: a request's check does not open the ordinary actions.
    const form = formOf(page.text);
    const key = t.authenticators.get("amgad");
    const confirm = await browser.passkeyForm(
      form?.options as string,
      "/confirm?back=/",
      Browser.csrfFrom(page.text),
      (publicKey) => (key as NonNullable<typeof key>).signIn(publicKey),
      {},
    );
    expect(confirm.status).toBe(401);
    // A touch without fingerprint, face or PIN.
    const touch = await approve(t, browser, page.text, { touch: true });
    expect(touch.status).toBe(401);
    // No passkey at all, though the session was confirmed a moment ago.
    const { csrf, ...fields } = form?.fields ?? {};
    const none = await browser.post("/request", {
      csrf: csrf as string,
      ...fields,
    });
    expect(none.status).toBe(401);
    expect(calls).toEqual([]);
  });

  test("a customer who changed since the page was opened is shown again, not changed", async () => {
    const { t, browser, record, calls } = await setup();
    const page = await browser.get(link(EXTEND));
    record.licences = [licence({ periodEnd: `${day(15)}T23:59:59+02:00` })];
    const answer = await approve(t, browser, page.text);
    expect(answer.status).toBe(409);
    expect(answer.text).toContain("changed since you opened");
    expect(calls).toEqual([]);
    const again = await approve(t, browser, answer.text);
    expect(again.status).toBe(303);
    expect(calls).toHaveLength(1);
  });

  test("no answer is 'look first', and it is not sent again", async () => {
    const { t, browser, calls, answers } = await setup();
    answers.lost = true;
    const page = await browser.get(link(EXTEND));
    const sent = await approve(t, browser, page.text);
    const result = await browser.get(sent.location as string);
    expect(result.text).toContain("look at the customer before");
    expect(result.text).not.toContain("Done: demo-shop");
    await approve(t, browser, page.text);
    expect(calls).toHaveLength(1);
    // The next request for this customer says so.
    answers.lost = false;
    const next = await browser.get(link({ do: "extend", until: day(21) }));
    expect(next.text).toContain("had no clear answer");
    // And waits until blackark.uk would no longer take the first one, however late it arrives.
    t.clock.now += 9 * 60_000;
    const early = await approve(t, browser, next.text);
    expect(early.status).toBe(409);
    expect(early.text).toContain("has no answer yet");
    expect(calls).toHaveLength(1);
    t.clock.now += 2 * 60_000;
    expect((await approve(t, browser, early.text)).status).toBe(303);
    expect(calls).toHaveLength(2);
  });

  test("a pause at blackark.uk is not done, and leaves the limits as they were", async () => {
    const { t, browser, answers } = await setup();
    answers.paused = true;
    for (let n = 0; n < 3; n++) {
      const page = await browser.get(link(EXTEND));
      const sent = await approve(t, browser, page.text);
      const result = await browser.get(sent.location as string);
      expect(result.text).toContain("Not done: demo-shop");
    }
    answers.paused = false;
    const page = await browser.get(link(EXTEND));
    const done = await approve(t, browser, page.text);
    expect((await browser.get(done.location as string)).text).toContain(
      "Done: demo-shop",
    );
  });
});

describe("its limits", () => {
  const refused = async (
    fields: Record<string, string>,
    licences?: Licence[],
  ) => {
    const { browser } = await setup({ licences });
    const page = await browser.get(link(fields));
    expect(formOf(page.text)).toBeNull();
    expect(page.text).toContain('href="/customers/demo-shop/manage"');
    current?.cleanup();
    current = null;
    return page.text;
  };

  test("a licence is only ever made longer, and by 31 days at most", async () => {
    await refused({ do: "extend", until: day(10) });
    await refused({ do: "extend", until: day(5) });
    await refused({ do: "extend", until: day(42) });
    await refused({ do: "extend", until: "2026-02-31" });
    await refused({ do: "extend", until: "soon" });
    const { browser } = await setup();
    expect(
      formOf((await browser.get(link({ do: "extend", until: day(41) }))).text),
    ).not.toBeNull();
  });

  test("31 days in 90 for one customer, and two signed licences a day", async () => {
    const { t, browser, calls } = await setup();
    for (const until of [day(15), day(20)]) {
      const page = await browser.get(link({ do: "extend", until }));
      expect((await approve(t, browser, page.text)).status).toBe(303);
    }
    expect(calls).toHaveLength(2);
    const third = await browser.get(link({ do: "extend", until: day(21) }));
    expect(third.text).toContain("two licences a day");
    expect(formOf(third.text)).toBeNull();

    t.clock.now += 2 * DAY;
    await browser.signIn("amgad", t.code("amgad"));
    const more = await browser.get(link({ do: "extend", until: day(42) }));
    expect(more.text).toContain("31 days in 90");
    expect(formOf(more.text)).toBeNull();
    const within = await browser.get(link({ do: "extend", until: day(41) }));
    expect(formOf(within.text)).not.toBeNull();
  });

  test("not a paid, held, ended or unclear licence", async () => {
    await refused(EXTEND, []);
    await refused(EXTEND, [licence({ subscriptionId: "sub_1" })]);
    await refused(EXTEND, [licence({ held: 1 })]);
    await refused(EXTEND, [licence({ status: "canceled" })]);
    await refused(EXTEND, [licence(), licence({ subscriptionId: "board_2" })]);
  });

  test("a new licence: no licence yet, small, without phone", async () => {
    const issue = {
      do: "issue",
      plan: "team",
      people: "1",
      employees: "20",
      until: day(20),
    };
    await refused(issue);
    const { browser } = await setup();
    const at = (over: Record<string, string>) =>
      browser.get(link({ ...issue, customer: "demo-clinic", ...over }));
    expect(formOf((await at({})).text)).not.toBeNull();
    for (const over of [
      { plan: "enterprise" },
      { people: "6" },
      { people: "0" },
      { employees: "500" },
      { employees: "" },
      { plan: "agent", employees: "20" },
      { until: day(32) },
    ] as Record<string, string>[])
      expect([over, formOf((await at(over)).text)]).toEqual([over, null]);
  });

  test("free sub-profiles are never fewer or shorter than now, and two at most", async () => {
    const free = { do: "free-sub-profiles", count: "2", until: day(20) };
    const { browser, record } = await setup();
    expect(formOf((await browser.get(link(free))).text)).not.toBeNull();
    for (const over of [{ count: "3" }, { count: "0" }, { until: day(32) }])
      expect(
        formOf((await browser.get(link({ ...free, ...over }))).text),
      ).toBeNull();
    record.subprofiles.freeSetHere = {
      count: 2,
      until: `${day(25)}T23:59:59+02:00`,
    };
    expect(formOf((await browser.get(link(free))).text)).toBeNull();
    expect(
      formOf(
        (await browser.get(link({ ...free, count: "1", until: day(26) }))).text,
      ),
    ).toBeNull();
    expect(
      formOf((await browser.get(link({ ...free, until: day(26) }))).text),
    ).not.toBeNull();
  });

  test("everything else only opens the customer's page", async () => {
    for (const what of [
      "refund",
      "stripe.refund",
      "cancel",
      "phone.credit",
      "",
    ])
      await refused({ do: what, euros: "10" });
  });

  test("the reason is plain text: no markup, address, link or hidden characters", async () => {
    const { browser } = await setup();
    const page = await browser.get(
      link({
        ...EXTEND,
        why: `<b>Approve</b> now\u202e\u200b see https://evil.example/x or evil.example/y, write to a@b.example ${"long ".repeat(200)}`,
      }),
    );
    // The language button has the whole link in its address, to come back to; nobody reads it there.
    const shown = page.text.replace(/href="\/lang\?[^"]+"/, "");
    expect(shown).toContain("&lt;b&gt;Approve&lt;/b&gt; now see");
    expect(shown).not.toContain("evil.example");
    expect(shown).not.toContain("b.example");
    expect(shown).not.toContain("\u202e");
    expect(shown.split("long ").length).toBeLessThan(130);
  });
});

test("the language button goes back to a page of this board only", async () => {
  const { browser } = await setup();
  for (const back of [
    "//evil.example",
    "/\t/evil.example",
    "/\\evil.example",
    "/Δ",
  ])
    expect(
      (await browser.get(`/lang?to=en&back=${encodeURIComponent(back)}`))
        .location,
    ).toBe("/");
});

describe("which customer", () => {
  test("the page says what is known of them, and warns of a customer with nearly the same id", async () => {
    const { browser } = await setup({
      licences: [
        licence(),
        licence({ subscriptionId: "board_0", status: "canceled" }),
      ],
    });
    const page = await browser.get(link(EXTEND));
    expect(page.text).toContain("Last heard from");
    expect(page.text).toContain(
      "Earlier licences that ended or were stopped: 1",
    );
    expect(page.text).not.toContain("nearly the same id");
    const other = await browser.get(link({ ...EXTEND, customer: "dem0-shop" }));
    expect(other.text).toContain("nearly the same id");
    expect(other.text).toContain("demo-shop");
  });

  test("ids that a person can take for one another", () => {
    for (const [a, b] of [
      ["acme1", "acmel"],
      ["acme1", "acmeI"],
      ["demo-shop", "demo_shop"],
      ["demo-shop", "dem0-shop"],
      ["demo-shop", "demo-shops"],
      ["demo-shop", "demo-shpo"],
      ["rnedical", "medical"],
    ] as [string, string][])
      expect([a, b, looksLike(a, b)]).toEqual([a, b, true]);
    for (const [a, b] of [
      ["demo-shop", "demo-shop"],
      ["demo-shop", "demo-clinic"],
      ["abc", "abd"],
    ] as [string, string][])
      expect([a, b, looksLike(a, b)]).toEqual([a, b, false]);
  });
});

describe("what is written for good", () => {
  test("the audit log has no word of the reason", async () => {
    const { t, browser } = await setup();
    const url = link({ ...EXTEND, why: "Maria Example asked" });
    const page = await browser.get(url);
    await approve(t, browser, page.text);
    const log = JSON.stringify(await readAudit(t.sql, 50, 0));
    expect(log).toContain("request:demo-shop");
    expect(log).not.toContain("Maria");
  });
});

describe("who approves", () => {
  test("nobody until an owner names them, not even an owner", async () => {
    const { browser } = await setup({ approver: false });
    const page = await browser.get(link(EXTEND));
    expect(page.status).toBe(200);
    expect(formOf(page.text)).toBeNull();
    expect(page.text).toContain("not named to approve requests");
    await mark(browser, "amgad", "on");
    expect(formOf((await browser.get(link(EXTEND))).text)).not.toBeNull();
  });

  test("an administrator cannot name anybody, and can switch somebody off", async () => {
    const { t, browser } = await setup();
    await t.addAccount("coo", "admin");
    await t.addAccount("help", "support");
    const admin = t.browser();
    await admin.signIn("coo", t.code("coo"));
    expect((await mark(admin, "coo", "on")).status).toBe(403);
    expect(formOf((await admin.get(link(EXTEND))).text)).toBeNull();
    // Support changes no customer, so an owner cannot name them either.
    expect((await mark(browser, "help", "on")).status).toBe(400);
    const support = t.browser();
    await support.signIn("help", t.code("help"));
    expect((await support.get(link(EXTEND))).status).toBe(403);
    expect((await support.get("/requests")).status).toBe(403);
    expect((await mark(admin, "amgad", "off")).status).toBe(303);
    expect(formOf((await browser.get(link(EXTEND))).text)).toBeNull();
  });

  test("switched off between the page and the approval: nothing is done", async () => {
    const { t, browser, calls } = await setup();
    const page = await browser.get(link(EXTEND));
    await mark(browser, "amgad", "off");
    expect((await approve(t, browser, page.text)).status).toBe(403);
    expect(calls).toEqual([]);
  });

  test("a reset or disabled account has to be named again", async () => {
    const { t } = await setup();
    const named = () =>
      t.sql.all(
        "SELECT 1 FROM board_settings WHERE name LIKE 'request-approver:%'",
      );
    expect(await named()).toHaveLength(1);
    const account = await findAccount(t.sql, "amgad");
    if (!account) throw new Error("no account");
    await resetAccount(t.sql, account, START);
    expect(await named()).toHaveLength(0);
    await t.sql.run(
      "INSERT INTO board_settings (name, value, changed_at, changed_by) VALUES (?, 'on', 1, 'amgad')",
      `request-approver:${account.id}`,
    );
    await disableAccount(t.sql, account, START);
    expect(await named()).toHaveLength(0);
  });
});

describe("opening the link from another website", () => {
  test("goes by a page of the board, to the sign-in, and back to the request", async () => {
    const { t, browser } = await setup();
    const url = link(EXTEND);
    // The browser keeps the board's cookie to itself on a click from another website.
    const outside = t.browser();
    const first = await outside.request(url, {
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect(first.status).toBe(200);
    expect(first.text).toContain("Open the request");
    expect(first.text).not.toContain("Trial runs on");
    const next = /<a class="button" href="([^"]+)"/
      .exec(first.text)?.[1]
      ?.replaceAll("&amp;", "&") as string;
    expect(next).toBe(url);
    // Signed in already: the click on the board's own page carries the cookie.
    expect(formOf((await browser.get(next)).text)).not.toBeNull();
    // Not signed in: the sign-in, then the request.
    const login = await outside.get(next);
    expect(login.status).toBe(303);
    expect(login.location).toBe(`/login?back=${encodeURIComponent(url)}`);
    const page = await outside.get(login.location as string);
    const back = /name="back" value="([^"]*)"/
      .exec(page.text)?.[1]
      ?.replaceAll("&amp;", "&") as string;
    expect(back).toBe(url);
    const key = t.authenticators.get("amgad");
    t.clock.now += 60_000;
    const signedIn = await outside.passkeyForm(
      "/login/options",
      "/login",
      Browser.csrfFrom(page.text),
      (publicKey) => (key as NonNullable<typeof key>).signIn(publicKey),
      { code: t.code("amgad"), back },
    );
    expect(signedIn.location).toBe(url);
  });

  test("the sign-in leads nowhere else", async () => {
    const { t } = await setup();
    const outside = t.browser();
    for (const back of [
      "https://evil.example/request?do=extend",
      "//evil.example/request?do=extend",
      "/\\evil.example",
      "/accounts",
      "/request/../accounts",
      "/request?do=Δ",
      "/request?do=extend&why=a b",
    ]) {
      const page = await outside.get(`/login?back=${encodeURIComponent(back)}`);
      expect(page.text).not.toContain('name="back"');
    }
  });
});

describe("the ordinary customer page (found on 27 Dec 2026)", () => {
  const act = async (
    browser: Browser,
    page: string,
    fields: Record<string, string>,
  ) => {
    const form = page
      .split("<form")
      .find((one) => one.includes(`value="${fields.action}"`));
    return browser.post("/customers/demo-shop/act", {
      csrf: Browser.csrfFrom(page),
      once: /name="once" value="([0-9a-f]{32})"/.exec(form ?? "")?.[1] ?? "",
      ...fields,
    });
  };

  test("'Issue a licence' pressed twice issues one", async () => {
    const { browser, calls } = await setup({ licences: [] });
    const page = await browser.get("/customers/demo-shop/manage");
    const fields = {
      action: "blackark.licence.issue",
      plan: "team",
      seats: "1",
      until: day(20),
    };
    const first = await act(browser, page.text, fields);
    const second = await act(browser, page.text, fields);
    expect(first.location).toContain("?done=");
    expect(second.location).toContain("already%20sent");
    expect(calls).toHaveLength(1);
  });

  test("'Extend' does not make a licence shorter", async () => {
    const { browser, calls } = await setup();
    const page = await browser.get("/customers/demo-shop/manage");
    const answer = await act(browser, page.text, {
      action: "blackark.licence.extend",
      target: "board_1",
      until: day(5),
    });
    expect(answer.location).toContain("?error=");
    expect(calls).toEqual([]);
  });
});
