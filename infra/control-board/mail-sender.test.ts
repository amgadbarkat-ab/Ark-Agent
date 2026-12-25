/** Whose mail it is, from the mail system's own fields to the case: the real mail reader (mail.ts). */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { closeBoard, mailbox, setup } from "./assistant-test-helpers";
import { reachOf } from "./cases";
import { FAILED_SENDER, pollMailbox, UNCONFIRMED_SENDER } from "./intake";
import { graphMailbox } from "./mail";
import {
  graph,
  mail,
  NOW,
  SETTINGS,
  startAgain,
  taken,
} from "./mail-test-helpers";

beforeEach(startAgain);
afterEach(closeBoard);

const MARIA = "maria@shop.example";
const to = ["support@blackark.uk"];
/** What Exchange writes for a sender of this site, as Microsoft describes it. */
const result = (
  site: string,
  over: { dmarc?: string; compauth?: string } = {},
) =>
  `spf=pass (sender IP is 203.0.113.9)\r\n smtp.mailfrom=${site}; dkim=pass (signature was verified)\r\n header.d=${site};dmarc=${over.dmarc ?? "pass"} action=none\r\n header.from=${site};compauth=${over.compauth ?? "pass reason=100"}`;

const reader = (stored: Parameters<typeof graph>[0]) =>
  graphMailbox(SETTINGS, { fetch: graph(stored).fetch, now: NOW });
const checkOf = async (fields: Parameters<typeof mail>[0]) =>
  (await reader([mail({ to, ...fields })]).unseen())[0]?.check;

describe("the sender's address is the mail system's own field", () => {
  const other = "other@else.example";
  test.each([
    ["a long name", "x".repeat(400)],
    ["an address as the name", MARIA],
    ["a name that ends as an address", `Maria <${MARIA}>`],
    [
      "a name that fills the space with an address at its end",
      `${"x".repeat(300 - MARIA.length - 2)}<${MARIA}>`,
    ],
    ["a long name that begins with an address", `<${MARIA}>${" ".repeat(400)}`],
    ["a name of several lines", `Maria\nFrom: <${MARIA}>\n\nHello`],
  ])("%s changes nothing about it", async (_what, name) => {
    const { t, browser, call, fromApp } = await setup({ mailer: mailbox() });
    await fromApp();
    const from = { address: other, name };
    const checks = [result("else.example")];
    await pollMailbox(
      t.sql,
      reader([
        mail({ to, from, checks, subject: "Re: [Case #1]", text: "WORDS-1" }),
        mail({ to, from, checks, subject: "New", text: "WORDS-2" }),
      ]),
      t.clock.now,
    );
    // On the customer's case it is somebody else's; a case of its own is answered at its own address.
    const seen = await call("GET", "/operator/cases/1");
    expect(seen.body.heldBack).toBe(1);
    expect(seen.text).not.toContain("WORDS-1");
    const page = (await browser.get("/cases/1")).text;
    expect(page).toContain(UNCONFIRMED_SENDER);
    expect(page).toContain(`&lt;${other}&gt;\n`.trim());
    expect((await reachOf(t.sql, 2))?.email).toBe(other);
  });

  test("a customer's own address is known by any name, and is where the answer goes", async () => {
    const mailer = mailbox();
    const { t, browser, csrf, call } = await setup({ mailer });
    const checks = [result("shop.example")];
    const long = { address: MARIA, name: `${"Maria ".repeat(100)}<${other}>` };
    await pollMailbox(
      t.sql,
      reader([
        mail({ to, checks, from: long, text: "First." }),
        mail({
          to,
          checks,
          from: { address: "Maria@Shop.example" },
          subject: "Re: [Case #1]",
          text: "Second.",
        }),
      ]),
      t.clock.now,
    );
    const seen = await call("GET", "/operator/cases/1");
    expect(seen.body.messages.map((one: { text: string }) => one.text)).toEqual(
      ["First.", "Second."],
    );
    await browser.post("/cases/1", {
      csrf,
      action: "reply",
      body: "Please try again.",
    });
    expect(mailer.sent.at(-1)?.to).toBe(MARIA);
  });

  test.each([
    ["too long", `${MARIA}${".example".repeat(40)}`],
    ["two in one", `${MARIA},${other}`],
    ["in brackets", `x <${MARIA}>`],
    ["without a site", "maria"],
    ["none", undefined],
  ])("an address that is none (%s) is nobody's", async (_what, address) => {
    const { t, browser, call } = await setup({ mailer: mailbox() });
    const from = { ...(address ? { address } : {}), name: MARIA };
    const checks = [result("shop.example")];
    await pollMailbox(
      t.sql,
      reader([mail({ to, from, checks, subject: "New", text: "WORDS" })]),
      t.clock.now,
    );
    expect((await reachOf(t.sql, 1))?.email ?? null).toBeNull();
    const seen = await call("GET", "/operator/cases/1");
    expect(seen.body).toMatchObject({ heldBack: 1, case: { subject: null } });
    expect((await browser.get("/cases/1")).text).toContain(
      "(no usable address)",
    );
  });
});

describe("a clear pass is tied to the address that is shown", () => {
  test.each([
    // DMARC, or a reason that says the server or the signature is of that site.
    ["pass", "pass reason=100", "passed"],
    ["pass", "pass reason=130", "passed"],
    ...["100", "101", "102", "109", "115"].map((reason) => [
      "bestguesspass",
      `pass reason=${reason}`,
      "passed",
    ]),
    ...[
      "103",
      "104",
      "108",
      "111",
      "112",
      "116",
      "130",
      "701",
      "704",
      "999",
    ].map((reason) => ["none", `pass reason=${reason}`, undefined]),
    ["none", "pass", undefined],
    ["none", "pass reason=1000", undefined],
    ["fail", "pass reason=130", undefined],
    ["fail", "pass reason=100", undefined],
    ["pass", "softpass reason=201", undefined],
    ["pass", "none reason=905", undefined],
  ] as [string, string, "passed" | undefined][])(
    "dmarc=%s, compauth=%s: %p",
    async (dmarc, compauth, expected) => {
      const checks = [result("example.com", { dmarc, compauth })];
      expect(await checkOf({ checks })).toBe(expected as never);
    },
  );

  test("the site it was checked for is the address's own", async () => {
    const from = { address: MARIA };
    for (const site of ["else.example", "mail.shop.example", "example"])
      expect(await checkOf({ from, checks: [result(site)] })).toBeUndefined();
    expect(await checkOf({ from, checks: [result("Shop.Example")] })).toBe(
      "passed",
    );
  });
});

describe("only what Exchange itself wrote is a pass", () => {
  const good = result("example.com");
  const named = (value: string) => ({ name: "Authentication-Results", value });

  test("as it arrives", async () => {
    expect(await checkOf({ checks: [good] })).toBe("passed");
  });

  test("a result that came with the message is none, whatever stands around it", async () => {
    const came = [
      [named(good)],
      [named(`mx.else.example; ${good}`)],
      // A copy of everything that Exchange writes.
      taken(good),
    ];
    for (const before of came)
      expect(await checkOf({ trace: taken(null, before) })).toBeUndefined();
    // Nor when Exchange found nothing clear.
    const unclear = result("example.com", { compauth: "none reason=451" });
    for (const before of came)
      expect(await checkOf({ trace: taken(unclear, before) })).toBeUndefined();
    // Nor without the lines of its way in.
    expect(await checkOf({ trace: [named(good)] })).toBeUndefined();
    expect(
      await checkOf({
        trace: [
          named(good),
          {
            name: "Received",
            value:
              "from x by mx.else.example with ESMTP id 1; Mon, 23 Nov 2026",
          },
        ],
      }),
    ).toBeUndefined();
  });

  test.each([
    ["it names another server", `mx.else.example; ${good}`],
    [
      "it names one in between",
      good.replace("; dkim", "; mx.else.example; dkim"),
    ],
    ["a result twice", `${good}; compauth=pass reason=100`],
    ["DMARC twice", `dmarc=pass header.from=example.com; ${good}`],
    [
      "a result inside a comment",
      "spf=none (compauth=pass reason=100; dmarc=pass header.from=example.com)",
    ],
    ["a comment that does not end", good.replace("verified)", "verified")],
    ["a quotation", good.replace("mailfrom=example.com", 'mailfrom="a;b"')],
    ["no site", good.replace("header.from=example.com", "")],
    ["another method", `${good}; iprev=pass`],
    ["cut", good.replace("(signature", `(${"x".repeat(4000)} signature`)],
    ["longer than is read", `${good}${" ".repeat(4000)}`],
  ])("not when %s", async (_what, check) => {
    expect(await checkOf({ checks: [check] })).toBeUndefined();
  });

  test("a clear failure is still one for staff", async () => {
    const { t, browser } = await setup();
    const checks = [
      result("example.com", { dmarc: "fail", compauth: "fail reason=000" }),
    ];
    await pollMailbox(t.sql, reader([mail({ to, checks })]), t.clock.now);
    expect((await browser.get("/cases/1")).text).toContain(
      FAILED_SENDER.replaceAll("'", "&#39;"),
    );
  });
});
