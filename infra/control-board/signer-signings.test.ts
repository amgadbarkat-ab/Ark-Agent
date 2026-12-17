import { afterEach, describe, expect, test } from "bun:test";
import { escapeHtml } from "./html";
import { manageExtension } from "./manage";
import { signerSignings } from "./sources";
import { type TestBoard, testBoard } from "./test-helpers";

/**
 * The licence signer on the board (Move 1, 17 Dec 2026; Amgad, 4 Dec: every function reflected on
 * the board). The signer answers GET /board/signings; the cron keeps it as the "signings" snapshot;
 * the Services page shows every licence it signed or refused and how many active installs still hold
 * an old-key licence, which the release that drops the old key (v0.1.75, 29 Dec) is checked against;
 * a customer's page shows theirs. Read-only.
 */
let current: TestBoard | null = null;
afterEach(() => {
  current?.cleanup();
  current = null;
});

async function signedIn() {
  const t = await testBoard((sql) => [
    manageExtension({ sql, blackark: null, stripe: null }),
  ]);
  current = t;
  await t.addAccount("maria", "support");
  const browser = t.browser();
  await browser.signIn("maria", t.code("maria"));
  return { t, browser };
}

function section(page: string, heading: string): string {
  const start = page.indexOf(`<h2>${heading}</h2>`);
  if (start < 0) return "";
  const next = page.indexOf("<h2>", start + 4);
  return page.slice(start, next < 0 ? undefined : next);
}

function row(page: string, key: string): string[] {
  const found = [...page.matchAll(/<tr>([\s\S]*?)<\/tr>/g)]
    .map((m) => m[1] ?? "")
    .find((r) => r.includes(key));
  if (!found) return [];
  return [...found.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) =>
    (m[1] ?? "")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

describe("the Services page: the licence signer", () => {
  test("counts the active installs still on the old key, and lists every licence signed or refused", async () => {
    const { browser } = await signedIn();
    const page = (await browser.get("/services")).text;
    // The service row: connected and answering.
    expect(row(page, "Licence signer")[1]).toContain("Up");
    const signer = section(page, "Licence signer");
    expect(signer).not.toBe("");
    // demo-shop's install is on the old key and seen 2 hours ago; demo-garage's is on the old key
    // but not seen for 10 days, so it is not counted; demo-clinic's is on the new key.
    expect(signer).toContain(
      "Active installs (seen in 7 days) still on the old licence key: 1",
    );
    expect(signer).toContain("Active installs on the new licence key: 1");
    // The only row with an add-on.
    const shop = row(signer, "<td>phone</td>");
    expect(shop.slice(1, 6)).toEqual([
      "demo-shop",
      "Checked with Stripe",
      "team 5",
      "2",
      "phone",
    ]);
    expect(shop[8]).toBe("Signed");
    const clinic = row(signer, "board:amgad");
    expect(clinic.slice(1, 4)).toEqual([
      "demo-clinic",
      "Signed by hand",
      "enterprise",
    ]);
    expect(row(signer, "demo-garage")[8]).toBe(
      "Refused The subscription is canceled.",
    );
    // Confirmations of the last 24 hours, by customer.
    expect(row(signer, "Confirmations").slice(0, 4)).toEqual([
      "demo-shop",
      "Confirmations",
      "24",
      "0",
    ]);
    expect(signer).toContain('<a href="/customers/demo-shop">demo-shop</a>');
    // Read-only.
    expect(signer).not.toContain("<form");
    expect(signer).toContain(
      escapeHtml(
        "Read-only. The signer signs a licence only when Stripe says it is paid, or by hand with its admin token; a licence is changed with the customer's licence actions.",
      ),
    );
  });

  test("in Greek", async () => {
    const { browser } = await signedIn();
    await browser.get("/lang?to=el&back=%2Fservices");
    const signer = section(
      (await browser.get("/services")).text,
      "Υπογραφή αδειών",
    );
    expect(signer).toContain(
      "Ενεργές εγκαταστάσεις (εμφανίστηκαν τις τελευταίες 7 ημέρες) ακόμη με το παλιό κλειδί άδειας: 1",
    );
    expect(signer).toContain("Ελέγχθηκε με το Stripe");
    expect(signer).toContain("Υπογράφηκε χειροκίνητα");
    expect(signer).not.toContain("Checked with Stripe");
  });

  test("not connected: says so and how, and still counts the installs from the check-ins", async () => {
    const { t, browser } = await signedIn();
    t.sources.signerConnected = false;
    await t.refresh();
    const signer = section(
      (await browser.get("/services")).text,
      "Licence signer",
    );
    expect(signer).toContain(
      escapeHtml(
        "The licence signer is not connected: set SIGNER_SIGNINGS_URL and SIGNER_BOARD_TOKEN.",
      ),
    );
    expect(signer).toContain(
      "Active installs (seen in 7 days) still on the old licence key: 1",
    );
    expect(signer).not.toContain("demo-clinic");
  });

  test("a failed refresh keeps the last record, marked as old", async () => {
    const { t, browser } = await signedIn();
    t.sources.signerDown = true;
    t.clock.now += 600_000;
    await t.refresh();
    const signer = section(
      (await browser.get("/services")).text,
      "Licence signer",
    );
    expect(signer).toContain("Could not refresh. Showing data from");
    expect(row(signer, "board:amgad")[1]).toBe("demo-clinic");
  });
});

describe("a customer's page: their signings", () => {
  test("only theirs, with how many of their installs are on the old key", async () => {
    const { browser } = await signedIn();
    const page = (await browser.get("/customers/demo-shop")).text;
    const signer = section(page, "Licence signer");
    expect(signer).toContain(
      "Active installs (seen in 7 days) still on the old licence key: 1",
    );
    expect(row(signer, "Checked with Stripe")[1]).toBe("demo-shop");
    expect(signer).not.toContain("demo-clinic");
    expect(signer).not.toContain("demo-garage");
  });
});

describe("the signer's record as a source", () => {
  const answer = {
    v: 1,
    publicKey: "c2lnbmVy",
    licences: [
      {
        at: "2027-01-01T09:00:00.000Z",
        kind: "licence",
        path: "stripe",
        customer: "demo-shop",
        subscription: "sub_1",
        plan: "team",
        seats: 2,
        maxAgents: 5,
        addons: [],
        validUntil: "2027-02-07T09:00:00.000Z",
        actor: null,
        reason: null,
        outcome: "signed",
        why: null,
        key: "ARK1-never-kept",
      },
    ],
    routine: [],
  };
  const answering = (body: unknown, status = 200) =>
    (async (_url: string, init: RequestInit) => {
      expect(new Headers(init.headers).get("authorization")).toBe(
        "Bearer board-token",
      );
      return Response.json(body, { status });
    }) as unknown as typeof fetch;

  test("read with its own token; only what the board shows is kept", async () => {
    const source = signerSignings({
      url: "https://signer.test/board/signings",
      token: "board-token",
      fetch: answering(answer),
    });
    const record = await source.list();
    expect(record?.licences[0]?.customer).toBe("demo-shop");
    expect(JSON.stringify(record)).not.toContain("ARK1-");
  });

  test("not connected without an address or a token; never over plain http", async () => {
    expect(await signerSignings({ token: "board-token" }).list()).toBeNull();
    expect(
      await signerSignings({ url: "https://signer.test/x" }).list(),
    ).toBeNull();
    await expect(
      signerSignings({
        url: "http://signer.test/board/signings",
        token: "board-token",
        fetch: answering(answer),
      }).list(),
    ).rejects.toThrow("https");
  });

  test("an answer it cannot read is an error, not an empty list", async () => {
    for (const bad of [
      { ...answer, v: 2 },
      { ...answer, licences: [{ customer: "demo-shop" }] },
    ]) {
      await expect(
        signerSignings({
          url: "https://signer.test/board/signings",
          token: "board-token",
          fetch: answering(bad),
        }).list(),
      ).rejects.toThrow();
    }
    await expect(
      signerSignings({
        url: "https://signer.test/board/signings",
        token: "board-token",
        fetch: answering({}, 404),
      }).list(),
    ).rejects.toThrow("404");
  });
});
