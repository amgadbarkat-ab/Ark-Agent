import { afterEach, describe, expect, test } from "bun:test";
import type { AccessCheck } from "./access";
import { readAudit } from "./audit";
import {
  Browser,
  type TestBoard,
  testBoard,
  VirtualAuthenticator,
} from "./test-helpers";
import { totp } from "./totp";

let current: TestBoard | null = null;
async function setup(options?: Parameters<typeof testBoard>[1]) {
  current = await testBoard(undefined, options);
  return current;
}
afterEach(() => {
  current?.cleanup();
  current = null;
});

async function lastAudit(t: TestBoard) {
  return (await readAudit(t.sql, 1, 0))[0];
}

describe("signing in with a passkey and the board's TOTP", () => {
  test("nothing is shown before sign-in: every page sends you to the sign-in form", async () => {
    const t = await setup();
    const browser = t.browser();
    for (const path of [
      "/",
      "/customers",
      "/customers/demo-shop",
      "/services",
      "/issues",
      "/audit",
      "/accounts",
      "/billing",
    ]) {
      const page = await browser.get(path);
      expect(page.status).toBe(303);
      expect(page.location).toBe("/login");
    }
    const login = await browser.get("/login");
    expect(login.text).toContain('data-passkey="/login/options"');
    expect(login.text).toContain('name="code"');
    expect(login.text).not.toContain('name="password"');
    expect(login.text).toContain('<script src="/webauthn.js" defer></script>');
    expect(login.text).not.toContain("demo-");
  });

  test("the passkey and a TOTP code sign you in, with a short-lived, locked-down cookie", async () => {
    const t = await setup();
    await t.addAccount("maria", "support");
    const browser = t.browser();
    const signedIn = await browser.signIn("maria", t.code("maria"));
    expect(signedIn.status).toBe(303);
    expect(signedIn.location).toBe("/");
    const cookie = signedIn.response.headers
      .getSetCookie()
      .find((line) => line.startsWith("__Host-ark_board="));
    for (const part of [
      "HttpOnly",
      "Secure",
      "SameSite=Strict",
      "Path=/",
      "Max-Age=28800",
    ])
      expect(cookie).toContain(part);
    expect(cookie).not.toContain("Domain=");
    const home = await browser.get("/");
    expect(home.status).toBe(200);
    expect(home.text).toContain("maria");
    const signIns = (await readAudit(t.sql, 10, 0)).filter(
      (row) => row.action === "sign-in",
    );
    expect(signIns).toMatchObject([
      { actor: "maria", role: "support", outcome: "ok", detail: "passkey" },
    ]);
  });

  test("the passkey without the right code does not sign in, and neither does a code without the passkey", async () => {
    const t = await setup();
    await t.addAccount("maria", "support");
    expect((await t.browser().signIn("maria", "000000")).status).toBe(401);
    // A code alone, with no passkey at all.
    const stranger = new VirtualAuthenticator();
    expect(
      (await t.browser().signIn("maria", t.code("maria"), stranger)).status,
    ).toBe(401);
    expect(await lastAudit(t)).toMatchObject({
      action: "sign-in",
      outcome: "refused",
      detail: "unknown passkey",
    });
  });

  test("a passkey answer for another site, or signed with another key, is refused", async () => {
    const t = await setup();
    await t.addAccount("maria", "support");
    const passkey = t.authenticators.get("maria") as VirtualAuthenticator;
    const browser = t.browser();
    const page = await browser.get("/login");
    const csrf = Browser.csrfFrom(page.text);
    const phishing = await browser.passkeyForm(
      "/login/options",
      "/login",
      csrf,
      (publicKey) =>
        passkey.signIn(publicKey, { origin: "https://board-example.evil" }),
      { code: t.code("maria") },
    );
    expect(phishing.status).toBe(401);
    expect(await lastAudit(t)).toMatchObject({
      detail: "passkey: wrong origin",
    });
    const other = (await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign"],
    )) as CryptoKeyPair;
    const forged = await browser.passkeyForm(
      "/login/options",
      "/login",
      csrf,
      (publicKey) => passkey.signIn(publicKey, { key: other.privateKey }),
      { code: t.code("maria") },
    );
    expect(forged.status).toBe(401);
    expect(await lastAudit(t)).toMatchObject({
      detail: "passkey: bad signature",
    });
  });

  test("a challenge is used once: a replayed passkey answer is refused", async () => {
    const t = await setup();
    await t.addAccount("maria", "support");
    const passkey = t.authenticators.get("maria") as VirtualAuthenticator;
    const browser = t.browser();
    const csrf = Browser.csrfFrom((await browser.get("/login")).text);
    const options = JSON.parse(
      (await browser.post("/login/options", { csrf })).text,
    );
    const answer = await passkey.signIn(options.publicKey);
    const fields = {
      csrf,
      challengeId: options.challengeId,
      ...answer,
      code: t.code("maria"),
    };
    expect((await browser.post("/login", fields)).status).toBe(303);
    t.clock.now += 30_000;
    // Another browser, with its own form token, replays the same passkey answer.
    const replay = t.browser();
    const replayCsrf = Browser.csrfFrom((await replay.get("/login")).text);
    expect(
      (
        await replay.post("/login", {
          ...fields,
          csrf: replayCsrf,
          code: t.code("maria"),
        })
      ).status,
    ).toBe(401);
    expect(await lastAudit(t)).toMatchObject({ detail: "challenge" });
  });

  test("a TOTP code that was already used cannot sign in again", async () => {
    const t = await setup();
    await t.addAccount("maria", "support");
    const code = t.code("maria");
    expect((await t.browser().signIn("maria", code)).status).toBe(303);
    t.clock.now += 5_000;
    expect((await t.browser().signIn("maria", code)).status).toBe(401);
    t.clock.now += 30_000;
    expect((await t.browser().signIn("maria", t.code("maria"))).status).toBe(
      303,
    );
  });

  test("after 5 failures an account is locked for 15 minutes, even with the right passkey and code", async () => {
    const t = await setup();
    await t.addAccount("maria", "support");
    for (let i = 0; i < 5; i++)
      expect((await t.browser().signIn("maria", "000000")).status).toBe(401);
    const locked = await t.browser().signIn("maria", t.code("maria"));
    expect(locked.status).toBe(429);
    expect(await lastAudit(t)).toMatchObject({
      action: "sign-in",
      outcome: "refused",
      detail: "locked",
    });
    t.clock.now += 15 * 60_000 + 1;
    expect((await t.browser().signIn("maria", t.code("maria"))).status).toBe(
      303,
    );
  });

  test("one address is stopped after 20 failures, whoever it tries", async () => {
    const t = await setup();
    await t.addAccount("maria", "support");
    for (let i = 0; i < 20; i++)
      await t.browser().signIn("nobody", "123456", new VirtualAuthenticator());
    expect((await t.browser().signIn("maria", t.code("maria"))).status).toBe(
      429,
    );
    const elsewhere = t.browser();
    elsewhere.ip = "198.51.100.9";
    expect((await elsewhere.signIn("maria", t.code("maria"))).status).toBe(303);
    // The address is never stored, nor a plain hash of it that every IPv4 address could be tried on.
    const keys = (
      await t.sql.all<{ key: string }>(
        "SELECT DISTINCT key FROM login_failures WHERE key LIKE 'ip:%'",
      )
    ).map((row) => row.key);
    expect(keys).toHaveLength(1);
    expect(keys[0]).not.toContain("203.0.113.7");
    expect(keys[0]).not.toBe(`ip:${t.sha256("203.0.113.7")}`);
  });

  test("the sign-in form and its passkey options need the pre-session CSRF token", async () => {
    const t = await setup();
    await t.addAccount("maria", "support");
    const browser = t.browser();
    await browser.get("/login");
    expect(
      (await browser.post("/login/options", { csrf: "x".repeat(43) })).status,
    ).toBe(403);
    expect(
      (
        await browser.post("/login", {
          csrf: "x".repeat(43),
          code: t.code("maria"),
        })
      ).status,
    ).toBe(403);
    expect(await lastAudit(t)).toMatchObject({
      action: "sign-in",
      outcome: "refused",
      detail: "csrf",
    });
  });

  test("a disabled account cannot sign in", async () => {
    const t = await setup();
    await t.addAccount("maria", "support");
    await t.sql.run(
      "UPDATE accounts SET status = 'disabled' WHERE username = 'maria'",
    );
    expect((await t.browser().signIn("maria", t.code("maria"))).status).toBe(
      401,
    );
  });
});

/** What refresh.js asks for once a minute. */
const refresh = (browser: Browser, path: string) =>
  browser.request(path, { headers: { "x-board-refresh": "1" } });

describe("a sensitive action needs a fresh check", () => {
  const LATER = 15 * 60_000 + 1;
  const create = (csrf: string) => ({
    csrf,
    action: "create",
    username: "nikos",
    role: "support",
  });
  async function owner(t: TestBoard, name = "maria") {
    await t.addAccount(name, "owner");
    const browser = t.browser();
    await browser.signIn(name, t.code(name));
    return {
      browser,
      csrf: Browser.csrfFrom((await browser.get("/accounts")).text),
    };
  }
  const accounts = async (t: TestBoard) =>
    (await t.sql.all<{ username: string }>("SELECT username FROM accounts"))
      .map((row) => row.username)
      .sort();
  const confirmWith = (
    browser: Browser,
    csrf: string,
    key: VirtualAuthenticator,
  ) =>
    browser.passkeyForm(
      "/confirm/options",
      "/confirm?back=%2Faccounts",
      csrf,
      (publicKey) => key.signIn(publicKey),
      {},
    );
  const keyOf = (t: TestBoard, name: string) =>
    t.authenticators.get(name) as VirtualAuthenticator;

  test("within 15 minutes of signing in it just works", async () => {
    const t = await setup();
    const { browser, csrf } = await owner(t);
    t.clock.now += 15 * 60_000;
    await browser.post("/accounts", create(csrf));
    expect(await accounts(t)).toEqual(["maria", "nikos"]);
  });

  test("later nothing is done, and the passkey opens the next 15 minutes", async () => {
    const t = await setup();
    const { browser, csrf } = await owner(t);
    t.clock.now += LATER;
    const asked = await browser.post("/accounts", create(csrf));
    expect(asked.location).toBe("/confirm?back=%2Faccounts");
    expect(await accounts(t)).toEqual(["maria"]);
    expect(await lastAudit(t)).toMatchObject({
      actor: "maria",
      outcome: "refused",
      detail: "confirm first",
    });
    expect((await browser.get("/confirm?back=%2Faccounts")).text).toContain(
      'data-passkey="/confirm/options"',
    );
    const done = await confirmWith(browser, csrf, keyOf(t, "maria"));
    expect(done.location).toBe("/accounts");
    expect(await lastAudit(t)).toMatchObject({
      action: "confirm",
      outcome: "ok",
    });
    expect(await accounts(t)).toEqual(["maria"]);
    await browser.post("/accounts", create(csrf));
    expect(await accounts(t)).toEqual(["maria", "nikos"]);
    t.clock.now += LATER;
    expect(
      (await browser.post("/accounts", { ...create(csrf), username: "eleni" }))
        .location,
    ).toBe("/confirm?back=%2Faccounts");
  });

  test("somebody else's passkey, or a sign-in's challenge, does not confirm", async () => {
    const t = await setup();
    const { browser, csrf } = await owner(t);
    await t.addAccount("eleni", "owner");
    t.clock.now += LATER;
    expect((await confirmWith(browser, csrf, keyOf(t, "eleni"))).status).toBe(
      401,
    );
    // A challenge made for signing in, before anybody is known.
    const page = await t.browser();
    const pre = Browser.csrfFrom((await page.get("/login")).text);
    const options = JSON.parse(
      (await page.post("/login/options", { csrf: pre })).text,
    );
    const signed = await keyOf(t, "maria").signIn(options.publicKey as never);
    expect(
      (
        await browser.post("/confirm?back=%2Faccounts", {
          csrf,
          challengeId: options.challengeId,
          ...signed,
        })
      ).status,
    ).toBe(401);
    expect((await browser.post("/accounts", create(csrf))).location).toBe(
      "/confirm?back=%2Faccounts",
    );
  });

  test("a touch is not enough: the passkey must check the person", async () => {
    const t = await setup();
    const { browser, csrf } = await owner(t);
    t.clock.now += LATER;
    const options = await browser.post("/confirm/options", { csrf });
    expect(JSON.parse(options.text).publicKey.userVerification).toBe(
      "required",
    );
    const touched = await browser.passkeyForm(
      "/confirm/options",
      "/confirm?back=%2Faccounts",
      csrf,
      (publicKey) => keyOf(t, "maria").signIn(publicKey, { touch: true }),
      {},
    );
    expect(touched.status).toBe(401);
    expect((await browser.post("/accounts", create(csrf))).location).toBe(
      "/confirm?back=%2Faccounts",
    );
    expect(await accounts(t)).toEqual(["maria"]);
  });

  test("a check's challenge cannot sign anybody in", async () => {
    const t = await setup();
    const { browser, csrf } = await owner(t);
    const options = JSON.parse(
      (await browser.post("/confirm/options", { csrf })).text,
    );
    const signed = await keyOf(t, "maria").signIn(options.publicKey as never);
    const other = t.browser();
    const pre = Browser.csrfFrom((await other.get("/login")).text);
    t.clock.now += 60_000;
    const answer = await other.post("/login", {
      csrf: pre,
      challengeId: options.challengeId,
      ...signed,
      code: t.code("maria"),
    });
    expect(answer.status).toBe(401);
  });

  test("five wrong tries lock it, also for the right passkey", async () => {
    const t = await setup();
    const { browser, csrf } = await owner(t);
    await t.addAccount("eleni", "owner");
    t.clock.now += LATER;
    for (let i = 0; i < 5; i++)
      expect((await confirmWith(browser, csrf, keyOf(t, "eleni"))).status).toBe(
        401,
      );
    expect((await confirmWith(browser, csrf, keyOf(t, "maria"))).status).toBe(
      429,
    );
  });

  test("it needs the form's token, and only leads back into the board", async () => {
    const t = await setup();
    const { browser, csrf } = await owner(t);
    expect(
      (await browser.post("/confirm/options", { csrf: "wrong" })).status,
    ).toBe(403);
    expect(
      (await browser.get("/confirm?back=https://evil.example")).text,
    ).toContain('href="/"');
    const done = await browser.passkeyForm(
      "/confirm/options",
      "/confirm?back=%2F%2Fevil.example",
      csrf,
      (publicKey) => keyOf(t, "maria").signIn(publicKey),
      {},
    );
    expect(done.location).toBe("/");
  });

  test("a customer's actions and a training package ask too; signing out does not", async () => {
    const t = await setup();
    const { browser, csrf } = await owner(t);
    t.clock.now += LATER;
    expect(
      (await browser.post("/customers/BA-1/act", { csrf, action: "refund" }))
        .location,
    ).toBe("/confirm?back=%2Fcustomers%2FBA-1%2Fmanage");
    expect((await browser.get("/training/sub_1/package")).location).toBe(
      "/confirm?back=%2Ftraining%2Fsub_1",
    );
    expect((await browser.post("/cases/7", { csrf })).status).toBe(404);
    expect((await browser.post("/logout", { csrf })).location).toBe("/login");
  });
});

describe("sessions", () => {
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;

  test("a session ends after 5 hours without a click, and after 8 hours in any case", async () => {
    const t = await setup();
    await t.addAccount("maria", "support");
    const browser = t.browser();
    await browser.signIn("maria", t.code("maria"));
    t.clock.now += 5 * HOUR;
    expect((await browser.get("/")).status).toBe(200);
    t.clock.now += 3 * HOUR + 1;
    expect((await browser.get("/")).location).toBe("/login?ended=1");

    const idle = t.browser();
    await idle.signIn("maria", t.code("maria"));
    t.clock.now += 5 * HOUR + 1;
    expect((await idle.get("/")).location).toBe("/login?ended=1");
  });

  test("a page that refreshes itself does not keep a session alive", async () => {
    const t = await setup();
    await t.addAccount("maria", "support");
    const browser = t.browser();
    await browser.signIn("maria", t.code("maria"));
    for (let minute = 0; minute < 300; minute += 30) {
      t.clock.now += 30 * MINUTE;
      expect((await refresh(browser, "/")).status).toBe(200);
    }
    t.clock.now += 1;
    expect((await refresh(browser, "/")).status).toBe(303);
  });

  test("a page left open is one look in the audit log every half hour, not one a minute", async () => {
    const t = await setup();
    await t.addAccount("maria", "support");
    const browser = t.browser();
    await browser.signIn("maria", t.code("maria"));
    const looks = async () =>
      (await readAudit(t.sql, 200, 0)).filter((row) => row.action === "view")
        .length;
    await browser.get("/customers");
    const first = await looks();
    for (let minute = 1; minute <= 30; minute++) {
      t.clock.now += MINUTE;
      await refresh(browser, "/customers");
    }
    expect(await looks()).toBe(first);
    t.clock.now += MINUTE;
    await refresh(browser, "/customers");
    expect(await looks()).toBe(first + 1);
    // Another part of the page is a look of its own, and so is a page that does not refresh itself.
    await refresh(browser, "/customers?plan=trial");
    expect(await looks()).toBe(first + 2);
    await t.sql.run(
      "UPDATE accounts SET role = 'owner' WHERE username = 'maria'",
    );
    for (let i = 0; i < 2; i++) await refresh(browser, "/audit");
    expect(await looks()).toBe(first + 4);
    // Another page asked for with the same header is a look of its own.
    await refresh(browser, "/billing");
    expect(await looks()).toBe(first + 5);
    await browser.get("/customers");
    expect(await looks()).toBe(first + 6);
  });

  test("the pages people watch refresh themselves; the audit log, accounts and actions do not", async () => {
    const t = await setup();
    await t.addAccount("maria", "owner");
    const browser = t.browser();
    expect((await browser.get("/login")).text).not.toContain("/refresh.js");
    await browser.signIn("maria", t.code("maria"));
    for (const path of ["/", "/customers", "/billing", "/services", "/issues"])
      expect((await browser.get(path)).text).toContain("/refresh.js");
    for (const path of ["/audit", "/accounts"])
      expect((await browser.get(path)).text).not.toContain("/refresh.js");
    const script = await browser.get("/refresh.js");
    expect(script.text).toContain('"x-board-refresh": "1"');
    expect(() => new Function(script.text)).not.toThrow();
  });

  test("signing out ends the session, and needs the CSRF token", async () => {
    const t = await setup();
    await t.addAccount("maria", "support");
    const browser = t.browser();
    await browser.signIn("maria", t.code("maria"));
    const home = await browser.get("/");
    expect((await browser.post("/logout", { csrf: "wrong" })).status).toBe(403);
    expect(
      (await browser.post("/logout", { csrf: Browser.csrfFrom(home.text) }))
        .status,
    ).toBe(303);
    expect((await browser.get("/")).status).toBe(303);
    expect(await lastAudit(t)).toMatchObject({
      actor: "maria",
      action: "sign-out",
    });
  });

  test("a form POST the browser sends with Origin null, but from the board itself, is taken", async () => {
    // Chrome sends `Origin: null` on a navigation POST when the page's referrer policy hides it;
    // `Sec-Fetch-Site: same-origin` still says it came from the board (the owner's setup, 19 Nov).
    const t = await setup();
    await t.addAccount("maria", "admin");
    const browser = t.browser();
    await browser.signIn("maria", t.code("maria"));
    const csrf = Browser.csrfFrom((await browser.get("/accounts")).text);
    const fromBoard = await browser.post(
      "/accounts",
      { csrf, action: "create", username: "nikos", role: "support" },
      { "sec-fetch-site": "same-origin", origin: "null" },
    );
    expect(fromBoard.status).not.toBe(403);
    const unknown = await browser.post(
      "/accounts",
      { csrf, action: "create", username: "eleni", role: "support" },
      // No Sec-Fetch-Site saying it came from the board: an opaque origin is not trusted.
      { "sec-fetch-site": "", origin: "null" },
    );
    expect(unknown.status).toBe(403);
  });

  test("a POST from another site is refused even with the token", async () => {
    const t = await setup();
    await t.addAccount("maria", "admin");
    const browser = t.browser();
    await browser.signIn("maria", t.code("maria"));
    const csrf = Browser.csrfFrom((await browser.get("/accounts")).text);
    const crossSite = await browser.post(
      "/accounts",
      { csrf, action: "create", username: "evil", role: "support" },
      { "sec-fetch-site": "cross-site", origin: "https://evil.example" },
    );
    expect(crossSite.status).toBe(403);
  });
});

describe("roles", () => {
  async function as(role: "owner" | "admin" | "support" | "read-only") {
    const t = await setup();
    await t.addAccount("person", role);
    const browser = t.browser();
    await browser.signIn("person", t.code("person"));
    return { t, browser };
  }

  test("support and read-only see the data pages, not the audit log or accounts", async () => {
    for (const role of ["support", "read-only"] as const) {
      const { t, browser } = await as(role);
      for (const path of [
        "/",
        "/customers",
        "/customers/demo-shop",
        "/services",
        "/issues",
        "/billing",
      ]) {
        expect((await browser.get(path)).status).toBe(200);
      }
      expect((await browser.get("/audit")).status).toBe(403);
      expect((await browser.get("/accounts")).status).toBe(403);
      expect(await lastAudit(t)).toMatchObject({
        action: "refused",
        target: "GET /accounts",
        outcome: "refused",
      });
      current?.cleanup();
      current = null;
    }
  });

  test("an admin adds support and read-only accounts, never an owner or another admin", async () => {
    const { t, browser } = await as("admin");
    const csrf = Browser.csrfFrom((await browser.get("/accounts")).text);
    const ok = await browser.post("/accounts", {
      csrf,
      action: "create",
      username: "eleni",
      role: "support",
    });
    expect(ok.text).toMatch(
      /https:\/\/board\.example\/setup\/[A-Za-z0-9_-]{43}/,
    );
    for (const role of ["owner", "admin"]) {
      expect(
        (
          await browser.post("/accounts", {
            csrf,
            action: "create",
            username: `x-${role}`,
            role,
          })
        ).status,
      ).toBe(403);
    }
    expect(
      await t.sql.all(
        "SELECT username, role, status FROM accounts ORDER BY username",
      ),
    ).toEqual([
      { username: "eleni", role: "support", status: "pending" },
      { username: "person", role: "admin", status: "active" },
    ]);
  });

  test("disabling an account ends its sessions at once", async () => {
    const { t, browser } = await as("owner");
    await t.addAccount("eleni", "support");
    const eleni = t.browser();
    await eleni.signIn("eleni", t.code("eleni"));
    expect((await eleni.get("/")).status).toBe(200);
    const csrf = Browser.csrfFrom((await browser.get("/accounts")).text);
    expect(
      (
        await browser.post("/accounts", {
          csrf,
          action: "disable",
          username: "eleni",
        })
      ).status,
    ).toBe(200);
    expect((await eleni.get("/")).status).toBe(303);
  });
});

describe("a new account's setup link", () => {
  async function made(t: TestBoard) {
    await t.addAccount("boss", "owner");
    const owner = t.browser();
    await owner.signIn("boss", t.code("boss"));
    const csrf = Browser.csrfFrom((await owner.get("/accounts")).text);
    const page = await owner.post("/accounts", {
      csrf,
      action: "create",
      username: "eleni",
      role: "read-only",
    });
    return (
      page.text.match(
        /https:\/\/board\.example(\/setup\/[A-Za-z0-9_-]{43})/,
      )?.[1] ?? ""
    );
  }

  test("registers a passkey and the TOTP key once; then the person signs in with them", async () => {
    const t = await setup();
    const path = await made(t);
    const eleni = t.browser();
    const form = await eleni.get(path);
    expect(form.text).toContain(`data-passkey="${path}/options"`);
    const secret = form.text.match(/secret=([A-Z2-7]+)/)?.[1] ?? "";
    const csrf = Browser.csrfFrom(form.text);
    const passkey = new VirtualAuthenticator();
    const wrongCode = await eleni.passkeyForm(
      `${path}/options`,
      path,
      csrf,
      (pk) => passkey.register(pk),
      { code: "000000" },
    );
    expect(wrongCode.status).toBe(400);
    const done = await eleni.passkeyForm(
      `${path}/options`,
      path,
      csrf,
      (pk) => passkey.register(pk),
      {
        code: totp(secret, t.clock.now),
      },
    );
    expect(done.text).toContain("Setup is done");
    expect((await t.browser().get(path)).status).toBe(404);
    t.clock.now += 30_000;
    expect(
      (await eleni.signIn("eleni", totp(secret, t.clock.now), passkey)).status,
    ).toBe(303);
    expect((await eleni.get("/customers")).status).toBe(200);
  });

  test("a passkey made for another site is refused at setup", async () => {
    const t = await setup();
    const path = await made(t);
    const eleni = t.browser();
    const form = await eleni.get(path);
    const secret = form.text.match(/secret=([A-Z2-7]+)/)?.[1] ?? "";
    const passkey = new VirtualAuthenticator("https://evil.example");
    const refused = await eleni.passkeyForm(
      `${path}/options`,
      path,
      Browser.csrfFrom(form.text),
      (pk) => passkey.register(pk),
      {
        code: totp(secret, t.clock.now),
      },
    );
    expect(refused.status).toBe(400);
    expect(await lastAudit(t)).toMatchObject({
      action: "account.setup",
      detail: "passkey: wrong origin",
    });
  });

  test("a setup link stops working after 24 hours", async () => {
    const t = await setup();
    const path = await made(t);
    t.clock.now += 24 * 3_600_000 + 1;
    expect((await t.browser().get(path)).status).toBe(404);
  });
});

describe("behind Cloudflare Access (FIRST_FACTOR=access)", () => {
  const accessFor =
    (allowed: Record<string, string>): AccessCheck =>
    async (request) => {
      const email =
        allowed[request.headers.get("cf-access-jwt-assertion") ?? ""];
      return email
        ? { ok: true, email }
        : { ok: false, reason: "no assertion" };
    };
  const access = accessFor({
    "jwt-maria": "maria@blackark.example",
    "jwt-guest": "guest@blackark.example",
  });

  test("Access's email names the account; the board's TOTP is still asked for", async () => {
    const t = await setup({ firstFactor: "access", access });
    await t.addAccount("maria", "support", "maria@blackark.example");
    const browser = t.browser();
    browser.extraHeaders["cf-access-jwt-assertion"] = "jwt-maria";
    const page = await browser.get("/login");
    expect(page.text).toContain("<strong>maria</strong>");
    expect(page.text).not.toContain("data-passkey");
    expect((await browser.signInWithCode("000000")).status).toBe(401);
    expect((await browser.signInWithCode(t.code("maria"))).status).toBe(303);
    expect((await browser.get("/")).status).toBe(200);
  });

  test("an Access email with no account gets nothing, and no assertion is refused outright", async () => {
    const t = await setup({ firstFactor: "access", access });
    const guest = t.browser();
    guest.extraHeaders["cf-access-jwt-assertion"] = "jwt-guest";
    expect((await guest.get("/login")).status).toBe(403);
    const around = await t.browser().get("/login");
    expect(around.status).toBe(403);
    expect(around.text).toBe("Not through Cloudflare Access.");
  });

  test("a session is tied to the person Access let through", async () => {
    const t = await setup({ firstFactor: "access", access });
    await t.addAccount("maria", "support", "maria@blackark.example");
    const browser = t.browser();
    browser.extraHeaders["cf-access-jwt-assertion"] = "jwt-maria";
    await browser.signInWithCode(t.code("maria"));
    browser.extraHeaders["cf-access-jwt-assertion"] = "jwt-guest";
    expect((await browser.get("/")).status).toBe(303);
  });
});
