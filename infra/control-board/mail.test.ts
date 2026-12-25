import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { graphToken } from "../microsoft-graph";
import { getCase, notes } from "./cases";
import { pollMailbox } from "./intake";
import { graphMailbox } from "./mail";
import { graph, mail, NOW, SETTINGS, startAgain } from "./mail-test-helpers";
import { type TestBoard, testBoard } from "./test-helpers";

let current: TestBoard | null = null;
afterEach(() => {
  current?.cleanup();
  current = null;
});

beforeEach(startAgain);

describe("General@ through Microsoft Graph, filtered on support@", () => {
  test("takes only messages sent to support@ (To or Cc), read or not; everything else is never fetched in full or marked read", async () => {
    const t = await testBoard();
    current = t;
    // The board knows demo-shop's administrator, who is the sender here (F8).
    await t.sql.run(
      "INSERT INTO customer_teams (customer_id, members, updated_at) VALUES (?, ?, ?)",
      "demo-shop",
      JSON.stringify([{ email: "customer@example.com", role: "admin" }]),
      "2026-11-18T09:00:00.000Z",
    );
    const inbox = [
      mail({
        to: ["support@blackark.uk"],
        subject: "Gmail stopped [customer:demo-shop]",
      }),
      mail({ subject: "An invoice from a supplier" }),
      mail({ cc: ["Support@BlackArk.uk"], subject: "Cc to support" }),
      mail({
        to: ["nosupport@blackark.uk"],
        subject: "Looks like support, is not",
      }),
      mail({
        to: ["support@blackark.uk"],
        subject: "Already read",
        isRead: true,
      }),
    ];
    const g = graph(inbox);
    const mailbox = graphMailbox(SETTINGS, { fetch: g.fetch, now: NOW });

    expect(await pollMailbox(t.sql, mailbox, t.clock.now)).toEqual([1, 2, 3]);
    expect(await getCase(t.sql, 1)).toMatchObject({
      customer_id: "demo-shop",
      channel: "email",
      subject: "Gmail stopped [customer:demo-shop]",
    });
    expect((await getCase(t.sql, 2))?.subject).toBe("Cc to support");
    expect((await notes(t.sql, 1))[0]?.body).toStartWith(
      "From: A Customer <customer@example.com>\nMessage-ID: m1@x\n",
    );
    expect(inbox.map((m) => [m.subject.slice(0, 12), m.isRead])).toEqual([
      ["Gmail stoppe", true],
      ["An invoice f", false],
      ["Cc to suppor", true],
      ["Looks like s", false],
      ["Already read", true],
    ]);
    // Opened in Outlook before the board saw it: still a case (live, 24 Nov).
    expect((await getCase(t.sql, 3))?.subject).toBe("Already read");
    // One sign-in, one list of ids and recipients, then only the two support@ messages, read in
    // full, then each marked read once its case is saved. Nothing else is asked for, changed,
    // moved, deleted or sent.
    expect(g.requests).toEqual([
      "POST /contoso-tenant-id/oauth2/v2.0/token client_credentials",
      "GET /v1.0/users/General%40blackark.uk/mailFolders/inbox/messages?…",
      "GET /v1.0/users/General%40blackark.uk/messages/g1?…",
      "GET /v1.0/users/General%40blackark.uk/messages/g3?…",
      "GET /v1.0/users/General%40blackark.uk/messages/g5?…",
      "PATCH /v1.0/users/General%40blackark.uk/messages/g1",
      "PATCH /v1.0/users/General%40blackark.uk/messages/g3",
      "PATCH /v1.0/users/General%40blackark.uk/messages/g5",
    ]);
    // The next run lists the Inbox again, and fetches nothing it already took.
    const before = g.requests.length;
    expect(await pollMailbox(t.sql, mailbox, t.clock.now)).toEqual([]);
    expect(
      g.requests.slice(before).filter((r) => r.includes("/messages/g")),
    ).toEqual([]);
  });

  test("a reply to a case's message becomes a note on it, even when both arrive in one run", async () => {
    const t = await testBoard();
    current = t;
    const first = mail({ to: ["support@blackark.uk"], subject: "Problem" });
    const g = graph([
      first,
      mail({
        to: ["support@blackark.uk"],
        subject: "Re: Problem",
        text: "More detail",
        inReplyTo: first.internetMessageId,
      }),
    ]);
    const mailbox = graphMailbox(SETTINGS, { fetch: g.fetch, now: NOW });
    expect(await pollMailbox(t.sql, mailbox, t.clock.now)).toEqual([1, 1]);
    expect((await notes(t.sql, 1)).at(-1)?.body.endsWith("More detail")).toBe(
      true,
    );
  });

  test("an answer to support@ that Exchange lists as General@ (the alias resolved), already read in Outlook, becomes a note on its case (live, 24 Nov)", async () => {
    const t = await testBoard();
    current = t;
    const first = mail({ to: ["support@blackark.uk"], subject: "STAFF TEST" });
    const g = graph([first]);
    const mailbox = graphMailbox(SETTINGS, { fetch: g.fetch, now: NOW });
    expect(await pollMailbox(t.sql, mailbox, t.clock.now)).toEqual([1]);
    const answer = mail({
      to: ["General@blackark.uk"],
      rawTo: "BlackArk Support <support@blackark.uk>",
      subject: "RE: [Case #1] STAFF TEST",
      text: "Got it.",
      isRead: true,
    });
    const g2 = graph([first, answer]);
    expect(
      await pollMailbox(
        t.sql,
        graphMailbox(SETTINGS, { fetch: g2.fetch, now: NOW }),
        t.clock.now,
      ),
    ).toEqual([1]);
    expect((await notes(t.sql, 1)).at(-1)?.body.endsWith("Got it.")).toBe(true);
    // A message to General@ only, with no support@ in any header, is still left alone.
    const plain = mail({ to: ["General@blackark.uk"], subject: "Supplier" });
    const g3 = graph([plain]);
    expect(
      await pollMailbox(
        t.sql,
        graphMailbox(SETTINGS, { fetch: g3.fetch, now: NOW }),
        t.clock.now,
      ),
    ).toEqual([]);
    expect(g3.requests.some((r) => r.includes(`/messages/${plain.id}`))).toBe(
      false,
    );
  });

  test("messages already taken do not use up a run: 7 for support@ go 5, then 2", async () => {
    const t = await testBoard();
    current = t;
    const g = graph(
      Array.from({ length: 7 }, () => mail({ to: ["support@blackark.uk"] })),
    );
    const mailbox = graphMailbox(SETTINGS, { fetch: g.fetch, now: NOW });
    expect((await pollMailbox(t.sql, mailbox, t.clock.now)).length).toBe(5);
    expect((await pollMailbox(t.sql, mailbox, t.clock.now)).length).toBe(2);
    expect(await pollMailbox(t.sql, mailbox, t.clock.now)).toEqual([]);
  });

  test("a refused sign-in reads nothing, and the error names neither the app nor the secret", async () => {
    const g = graph([mail({ to: ["support@blackark.uk"] })]);
    const mailbox = graphMailbox(
      { ...SETTINGS, clientSecret: "wrong-secret" },
      { fetch: g.fetch, now: NOW },
    );
    const error = await mailbox.unseen().catch((e: Error) => e);
    expect(String(error)).toBe("GraphError: sign-in refused (HTTP 401)");
    expect(String(error)).not.toContain("board-app-id");
    expect(g.requests).toEqual([
      "POST /contoso-tenant-id/oauth2/v2.0/token client_credentials",
    ]);
  });

  test("a tenant id that is not one is refused before any request", async () => {
    const g = graph([]);
    await expect(
      graphToken({ ...SETTINGS, tenantId: "evil.example/../x" }, g.fetch),
    ).rejects.toThrow("MS_TENANT_ID is not a tenant id");
    expect(g.requests).toEqual([]);
  });

  test("a run takes at most 5 messages, across pages; unread mail older than 14 days is left alone", async () => {
    const inbox = [
      mail({
        to: ["support@blackark.uk"],
        received: "2026-11-01T09:00:00.000Z",
      }),
      ...Array.from({ length: 120 }, (_, i) =>
        mail({
          to: [i % 30 === 29 ? "support@blackark.uk" : "general@blackark.uk"],
        }),
      ),
    ];
    const g = graph(inbox);
    const mailbox = graphMailbox(SETTINGS, { fetch: g.fetch, now: NOW });
    const taken = await mailbox.unseen();
    // Four support@ messages among 120 newer ones (three pages of 50), none of them 22 days old.
    expect(taken.map((m) => m.id)).toEqual([
      "m31@x",
      "m61@x",
      "m91@x",
      "m121@x",
    ]);
    expect(g.requests.filter((r) => r.includes("/mailFolders/")).length).toBe(
      3,
    );

    const many = graph(
      Array.from({ length: 8 }, () => mail({ to: ["support@blackark.uk"] })),
    );
    expect(
      (await graphMailbox(SETTINGS, { fetch: many.fetch, now: NOW }).unseen())
        .length,
    ).toBe(5);
  });

  test("a next page that points anywhere but Graph is not followed", async () => {
    const inbox = Array.from({ length: 60 }, () =>
      mail({ to: ["general@blackark.uk"] }),
    );
    const g = graph(inbox, {
      nextLink: "https://attacker.example/v1.0/users/x/messages",
    });
    const seen: string[] = [];
    const watched = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(new URL(String(input)).hostname);
      return g.fetch(input, init);
    }) as typeof fetch;
    expect(
      await graphMailbox(SETTINGS, { fetch: watched, now: NOW }).unseen(),
    ).toEqual([]);
    expect(seen).not.toContain("attacker.example");
  });

  test("the body is asked for as text, so no HTML reaches a case", async () => {
    const g = graph([
      mail({ to: ["support@blackark.uk"], text: "Plain words" }),
    ]);
    const [one] = await graphMailbox(SETTINGS, {
      fetch: g.fetch,
      now: NOW,
    }).unseen();
    expect(one?.text).toBe("Plain words");
  });

  test.each([
    ["no result", [], undefined],
    [
      "all passed",
      [
        "spf=pass (sender IP is 203.0.113.9) smtp.mailfrom=example.com; dkim=pass (signature was verified) header.d=example.com;dmarc=pass action=none header.from=example.com;compauth=pass reason=100",
      ],
      "passed",
    ],
    [
      "nothing to check",
      ["dkim=none (message not signed) header.d=none;dmarc=none action=none"],
      undefined,
    ],
    ...["none", "softpass", "neutral", "other"].map(
      (word): [string, string[], undefined] => [
        `the overall result is ${word}`,
        [
          `spf=pass; dkim=pass; dmarc=pass action=none header.from=example.com;compauth=${word} reason=400`,
        ],
        undefined,
      ],
    ),
    [
      "no overall result",
      ["spf=pass; dkim=pass; dmarc=pass action=none header.from=example.com"],
      undefined,
    ],
    [
      "a second result that says it passed",
      ["spf=none; compauth=none reason=405", "spf=pass; compauth=pass"],
      undefined,
    ],
    [
      "a result without an overall one stands first",
      ["dkim=none;dmarc=none action=none", "spf=pass; compauth=pass"],
      undefined,
    ],
    [
      "the overall result failed",
      ["spf=pass; compauth=fail reason=001"],
      "failed",
    ],
    [
      "DMARC failed, no overall result",
      ["spf=pass; DMARC=Fail action=none"],
      "failed",
    ],
    ["SPF failed and no signature", ["spf=softfail; dkim=none"], "failed"],
    [
      "SPF failed, signed",
      ["spf=fail; dkim=pass header.d=x.example"],
      undefined,
    ],
    [
      "one of two results failed",
      ["spf=pass; compauth=pass", "spf=fail; compauth=fail reason=000"],
      "failed",
    ],
  ] as [string, string[], "passed" | "failed" | undefined][])(
    "the mail system's own check of the sender: %s",
    async (_name, checks, result) => {
      const g = graph([mail({ to: ["support@blackark.uk"], checks })]);
      const [one] = await graphMailbox(SETTINGS, {
        fetch: g.fetch,
        now: NOW,
      }).unseen();
      expect(one?.check).toBe(result as never);
    },
  );
});
