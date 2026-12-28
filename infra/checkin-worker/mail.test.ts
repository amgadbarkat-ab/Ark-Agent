/** Emails through Microsoft Graph: what is sent, when the older path stays, and what a failure means. */
import { describe, expect, test } from "bun:test";
import { GRAPH, LOGIN } from "../microsoft-graph";
import { hmacHex } from "./crypto";
import { localD1 } from "./standins";
import { signedText, sodiumKeyPair } from "./test-helpers";
import { configFromEnv, createWorker } from "./worker";

const keys = sodiumKeyPair();
const trialKey = sodiumKeyPair();
const SETTINGS = {
  mail_tenant_id: "contoso-tenant-id",
  mail_client_id: "mail-app-id",
  mail_client_secret: "mail-app-secret",
};
const ONE_COM = {
  mail_url: "https://blackark.example/checkin/mail/",
  mail_secret: "mail-secret-for-tests-0123456789abcdef01",
};
const INSTALL = "9a0b1c2d-0000-4000-8000-000000000001";
const NOT_SENT = {
  error:
    "The email could not be sent. Try again in a few minutes, or contact BlackArk.",
};

type Asked = { url: string; init: RequestInit };

/** Microsoft (and one.com) as the test says: a status, or an error on the way. */
function setUp(
  config: Record<string, unknown> = SETTINGS,
  answer: (url: string) => Response | Error | undefined = () => undefined,
) {
  const { d1, db } = localD1(":memory:");
  const clock = { now: 1_800_000_000 };
  const asked: Asked[] = [];
  const log: string[] = [];
  const state = { answer };
  const settings = {
    selfserve_trial_secret_key: keys.secret,
    selfserve_trial_public_key: keys.public,
    trial_code_secret: "trial-code-secret-for-tests-0123456789abcdef",
    relay_secret: "relay-secret-for-tests-0123456789abcdef",
    trial_public_keys: [trialKey.public],
    phone_low_email: true,
    phone_low_email_reply_to: "General@blackark.uk",
    ...config,
  };
  const worker = createWorker({
    config: () => settings,
    now: () => clock.now,
    log: (line) => log.push(line),
    fetch: async (url, init = {}) => {
      asked.push({ url, init });
      const given = state.answer(url);
      if (given instanceof Error) throw given;
      if (given) return given;
      if (url.startsWith(LOGIN))
        return Response.json({ access_token: "app-token", expires_in: 3600 });
      if (url.startsWith(GRAPH)) return new Response(null, { status: 202 });
      return Response.json({ sent: true });
    },
  });
  const post = async (
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
  ) => {
    const response = await worker.fetch(
      new Request(`https://blackark.uk${path}`, {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "cf-connecting-ip": "192.0.2.1", ...headers },
      }),
      { DB: d1 },
    );
    const text = await response.text();
    return { status: response.status, body: JSON.parse(text) };
  };
  const start = (email = "maria@shop.example", install = INSTALL) =>
    post("/checkin/trial/", {
      action: "start",
      name: "Maria",
      company: "Shop",
      email,
      installId: install,
      language: "en",
    });
  const sends = () => asked.filter((one) => one.url.endsWith("/sendMail"));
  /** Emails sent before, so many seconds ago. */
  const sentBefore = (count: number, secondsAgo: number, kind = "other") => {
    const add = db.prepare("INSERT INTO mail_sends (kind, at) VALUES (?, ?)");
    for (let turn = 0; turn < count; turn++)
      add.run(kind, clock.now - secondsAgo);
  };
  const failures = () =>
    db
      .query("SELECT kind, COUNT(*) AS n FROM mail_failures GROUP BY kind")
      .all() as { kind: string; n: number }[];
  return {
    db,
    clock,
    asked,
    log,
    state,
    post,
    start,
    sends,
    sentBefore,
    failures,
  };
}
type SetUp = ReturnType<typeof setUp>;

const message = (one: Asked | undefined) => JSON.parse(String(one?.init.body));
const codeIn = (one: Asked | undefined) =>
  /\b\d{6}\b/.exec(
    message(one).message.body.content.replace(/<style.*?<\/style>|#\d+/g, ""),
  )?.[0] ?? "";
const confirm = (t: SetUp, code: string) =>
  t.post("/checkin/trial/", {
    action: "confirm",
    email: "maria@shop.example",
    installId: INSTALL,
    code,
  });

async function password(t: SetUp, action: "check" | "send", email = "n@b.gr") {
  const { payload, signature } = await signedText(trialKey.secret, {
    v: 1,
    customer: { id: "demo-shop", name: "Demo" },
    endsAt: "2099-01-01T00:00:00Z",
  });
  return t.post("/checkin/password/", {
    action,
    customerId: "demo-shop",
    installId: INSTALL,
    proof: { kind: "profile", profile: payload, signature },
    email,
    code: "41526374",
    language: "en",
  });
}

describe("an email through Microsoft Graph", () => {
  test("goes out from no-reply@ with the mark of a code, Reply-To, and no copy kept", async () => {
    const t = setUp();
    expect(await t.start()).toEqual({ status: 202, body: { sent: true } });
    expect(t.asked.map((one) => one.url)).toEqual([
      `${LOGIN}/contoso-tenant-id/oauth2/v2.0/token`,
      `${GRAPH}/users/no-reply%40blackark.uk/sendMail`,
    ]);
    const form = new URLSearchParams(String(t.asked[0]?.init.body));
    expect(Object.fromEntries(form)).toEqual({
      client_id: "mail-app-id",
      client_secret: "mail-app-secret",
      scope: "https://graph.microsoft.com/.default",
      grant_type: "client_credentials",
    });
    const [sent] = t.sends();
    expect(new Headers(sent?.init.headers).get("authorization")).toBe(
      "Bearer app-token",
    );
    expect(message(sent)).toEqual({
      message: {
        subject: "Your ArkAgent trial code",
        body: { contentType: "HTML", content: expect.any(String) },
        toRecipients: [{ emailAddress: { address: "maria@shop.example" } }],
        replyTo: [{ emailAddress: { address: "General@blackark.uk" } }],
        internetMessageHeaders: [{ name: "X-Ark-Mail", value: "code" }],
      },
      saveToSentItems: false,
    });
    expect((await confirm(t, codeIn(sent))).status).toBe(200);
  });

  test("the four subjects of a code email are marked; the used trial's is not", async () => {
    const t = setUp();
    await t.start();
    await password(t, "send");
    await t.post("/checkin/trial/", {
      action: "start",
      name: "N",
      company: "N",
      email: "n@other.example",
      installId: "9a0b1c2d-0000-4000-8000-000000000002",
      language: "el",
    });
    expect((await confirm(t, codeIn(t.sends()[0]))).status).toBe(200);
    // The same computer again: the trial was used.
    await t.start("other@other2.example");
    expect(
      t
        .sends()
        .map((one) => [
          message(one).message.subject,
          message(one).message.internetMessageHeaders?.[0].value,
        ]),
    ).toEqual([
      ["Your ArkAgent trial code", "code"],
      ["Your ArkAgent verification code", "code"],
      ["Your ArkAgent trial code / Ο κωδικός δοκιμής ArkAgent", "code"],
      ["Your ArkAgent trial", undefined],
    ]);
  });

  test("signs in once for as long as the sign-in is good, and again with other settings", async () => {
    const t = setUp();
    await t.start("a@a.example", "9a0b1c2d-0000-4000-8000-00000000000a");
    await t.start("b@b.example", "9a0b1c2d-0000-4000-8000-00000000000b");
    const signIns = () =>
      t.asked.filter((one) => one.url.startsWith(LOGIN)).length;
    expect(signIns()).toBe(1);
    t.clock.now += 3600;
    await t.start("c@c.example", "9a0b1c2d-0000-4000-8000-00000000000c");
    expect(signIns()).toBe(2);
  });

  test("another sender only by its setting", async () => {
    const t = setUp({ ...SETTINGS, mail_sender: "hello@blackark.uk" });
    await t.start();
    expect(t.sends()[0]?.url).toBe(
      `${GRAPH}/users/hello%40blackark.uk/sendMail`,
    );
  });

  test("the settings are the Worker's own, by name", () => {
    expect(
      configFromEnv({
        DB: null as never,
        MAIL_TENANT_ID: "t",
        MAIL_CLIENT_ID: "c",
        MAIL_CLIENT_SECRET: "s",
        MAIL_SENDER: "x@y.example",
      }),
    ).toEqual({
      mail_tenant_id: "t",
      mail_client_id: "c",
      mail_client_secret: "s",
      mail_sender: "x@y.example",
    });
  });

  for (const missing of Object.keys(SETTINGS))
    test(`without ${missing}, blackark.uk's mail/ sends as before`, async () => {
      const t = setUp({ ...SETTINGS, ...ONE_COM, [missing]: "" });
      expect((await t.start()).status).toBe(202);
      expect(t.asked.map((one) => one.url)).toEqual([ONE_COM.mail_url]);
    });
});

describe("an email that was certainly not sent", () => {
  const refusals: Array<[string, (url: string) => Response | Error | null]> = [
    [
      "the sign-in is refused",
      (url) =>
        url.startsWith(LOGIN) ? new Response("{}", { status: 401 }) : null,
    ],
    [
      "the sign-in cannot be reached",
      (url) => (url.startsWith(LOGIN) ? new TypeError("reset") : null),
    ],
    [
      "the message is refused",
      (url) =>
        url.startsWith(GRAPH) ? new Response("{}", { status: 403 }) : null,
    ],
    [
      "there are too many",
      (url) =>
        url.startsWith(GRAPH) ? new Response("{}", { status: 429 }) : null,
    ],
  ];
  for (const [name, answer] of refusals)
    test(`${name}: 502, said once, and not tried again or elsewhere`, async () => {
      const t = setUp(
        { ...SETTINGS, ...ONE_COM },
        (url) => answer(url) ?? undefined,
      );
      expect(await t.start()).toEqual({ status: 502, body: NOT_SENT });
      expect(t.asked.some((one) => one.url === ONE_COM.mail_url)).toBe(false);
      expect(t.sends().length).toBeLessThanOrEqual(1);
      expect(t.failures()).toEqual([{ kind: "not_sent", n: 1 }]);
      // Neither the address nor the code nor the secret is in the log.
      expect(t.log).toHaveLength(1);
      expect(t.log[0]).toStartWith("ark-mail: not sent: ");
      expect(t.log.join()).not.toMatch(/maria|shop|\d{6}|secret/);
    });

  test("does not use up the day's codes, and an earlier code still works", async () => {
    const t = setUp();
    await t.start();
    const first = codeIn(t.sends()[0]);
    t.state.answer = (url) =>
      url.startsWith(GRAPH) ? new Response("{}", { status: 403 }) : undefined;
    for (let turn = 0; turn < 3; turn++) {
      t.clock.now += 61;
      expect((await t.start()).status).toBe(502);
    }
    expect(
      t.db.query("SELECT codes, tries FROM selfserve_pending").all(),
    ).toEqual([{ codes: 1, tries: 0 }]);
    // Asked again at once: there is no code to wait for.
    expect((await t.start()).status).toBe(502);
    expect((await confirm(t, first)).status).toBe(200);
  });

  test("wrong codes typed stay counted", async () => {
    const t = setUp();
    await t.start();
    for (let turn = 0; turn < 5; turn++) await confirm(t, "000000");
    t.state.answer = (url) =>
      url.startsWith(GRAPH) ? new Response("{}", { status: 403 }) : undefined;
    t.clock.now += 61;
    expect((await t.start()).status).toBe(502);
    expect((await confirm(t, codeIn(t.sends()[0]))).body.error).toBe(
      "Too many wrong codes. Try again tomorrow.",
    );
  });

  test("the first code, never sent, opens nothing", async () => {
    const t = setUp(SETTINGS, (url) =>
      url.startsWith(GRAPH) ? new Response("{}", { status: 403 }) : undefined,
    );
    expect((await t.start()).status).toBe(502);
    expect((await confirm(t, codeIn(t.sends()[0]))).body.code).toBe("expired");
    t.state.answer = () => undefined;
    expect((await t.start()).status).toBe(202);
    expect((await confirm(t, codeIn(t.sends()[1]))).status).toBe(200);
  });

  test("the answer is the same for a used trial, whose count stays too", async () => {
    const t = setUp();
    await t.start();
    expect((await confirm(t, codeIn(t.sends()[0]))).status).toBe(200);
    t.state.answer = (url) =>
      url.startsWith(GRAPH) ? new Response("{}", { status: 403 }) : undefined;
    const used = await t.start(
      "maria@shop.example",
      "9a0b1c2d-0000-4000-8000-000000000002",
    );
    expect(used).toEqual({ status: 429, body: expect.anything() });
    t.clock.now += 61;
    expect(
      await t.start(
        "maria@shop.example",
        "9a0b1c2d-0000-4000-8000-000000000002",
      ),
    ).toEqual({ status: 502, body: NOT_SENT });
    expect(t.db.query("SELECT codes FROM selfserve_pending").all()).toEqual([
      { codes: 1 },
    ]);
  });

  test("a password code: 502, and the day's limits do not count it", async () => {
    const t = setUp(SETTINGS, (url) =>
      url.startsWith(GRAPH) ? new Response("{}", { status: 403 }) : undefined,
    );
    for (let turn = 0; turn < 9; turn++)
      expect(await password(t, "send")).toEqual({
        status: 502,
        body: NOT_SENT,
      });
    expect(t.db.query("SELECT * FROM password_mails").all()).toEqual([]);
    t.state.answer = () => undefined;
    expect((await password(t, "send")).status).toBe(202);
  });

  test("whether codes can be sent at all is known before anybody's address is", async () => {
    const t = setUp();
    expect(await password(t, "check")).toEqual({
      status: 200,
      body: { ready: true },
    });
    expect(t.sends()).toEqual([]);
    const broken = setUp(SETTINGS, () => new Response("{}", { status: 401 }));
    expect(await password(broken, "check")).toEqual({
      status: 502,
      body: NOT_SENT,
    });
    expect(broken.failures()).toEqual([{ kind: "not_sent", n: 1 }]);
  });

  test("a low-balance email is tried again after the next call, only when it was not sent", async () => {
    const t = setUp(SETTINGS, (url) =>
      url.startsWith(GRAPH) ? new Response("{}", { status: 403 }) : undefined,
    );
    t.db.exec(
      "INSERT INTO phone_accounts (customer_id, balance_mils, email, country, updated_at) VALUES ('demo-shop', 5000, 'owner@shop.example', 'GR', 'a')",
    );
    let calls = 0;
    const charge = async () => {
      calls += 1;
      const body = {
        action: "charge",
        customerId: "demo-shop",
        callId: `CA${String(calls).padStart(32, "0")}`,
        parts: [{ kind: "incoming", seconds: 60 }],
      };
      const time = String(t.clock.now);
      const signature = await hmacHex(
        "relay-secret-for-tests-0123456789abcdef",
        `${time}.${JSON.stringify(body)}`,
      );
      return (
        await t.post("/checkin/phone/", body, {
          "x-ark-time": time,
          "x-ark-signature": signature,
        })
      ).status;
    };
    expect(await charge()).toBe(200);
    expect(await charge()).toBe(200);
    expect(t.sends()).toHaveLength(2);
    t.state.answer = (url) =>
      url.startsWith(GRAPH) ? new TypeError("reset") : undefined;
    await charge();
    await charge();
    expect(t.sends()).toHaveLength(3);
  });
});

describe("the most emails through Microsoft", () => {
  const cases: Array<[string, (t: SetUp) => void]> = [
    ["20 a minute", (t) => t.sentBefore(20, 59)],
    ["300 an hour", (t) => t.sentBefore(300, 3599)],
    ["1,500 a day", (t) => t.sentBefore(1500, 86399)],
  ];
  for (const [name, fill] of cases)
    test(`${name}: over it nothing is sent, and everybody reads the same`, async () => {
      const t = setUp();
      fill(t);
      expect(await t.start()).toEqual({ status: 502, body: NOT_SENT });
      expect(await password(t, "send")).toEqual({
        status: 502,
        body: NOT_SENT,
      });
      // Said before anybody's address is known, too.
      expect(await password(t, "check")).toEqual({
        status: 502,
        body: NOT_SENT,
      });
      expect(t.asked).toEqual([]);
      expect(t.failures()).toEqual([{ kind: "limit", n: 3 }]);
      expect(t.db.query("SELECT * FROM password_mails").all()).toEqual([]);
      expect(t.log[0]).toContain("the most emails");
      t.clock.now += 1;
      expect((await password(t, "check")).status).toBe(200);
      expect((await password(t, "send")).status).toBe(202);
    });

  test("requests at the same moment cannot pass it together", async () => {
    const t = setUp();
    t.sentBefore(18, 10);
    const answers = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        password(t, "send", `person${i}@shop.example`),
      ),
    );
    expect(answers.filter((one) => one.status === 202)).toHaveLength(2);
    expect(t.sends()).toHaveLength(2);
  });

  test("trial codes get half of it, so the other emails always have room", async () => {
    for (const [count, ago] of [
      [10, 30],
      [150, 3000],
      [750, 80_000],
    ] as const) {
      const t = setUp();
      t.sentBefore(count, ago, "trial");
      expect((await t.start()).status).toBe(502);
      expect((await password(t, "send")).status).toBe(202);
      expect(t.failures()).toEqual([{ kind: "limit", n: 1 }]);
    }
    // The other emails do not use up the trials' half.
    const t = setUp();
    t.sentBefore(200, 3000);
    expect((await t.start()).status).toBe(202);
    expect(
      t.db.query("SELECT kind FROM mail_sends WHERE kind = 'trial'").all(),
    ).toHaveLength(1);
  });

  test("a try that failed counts, and is not refunded", async () => {
    const t = setUp(SETTINGS, (url) =>
      url.startsWith(GRAPH) ? new Response("{}", { status: 403 }) : undefined,
    );
    t.sentBefore(18, 10);
    for (let turn = 0; turn < 3; turn++) await password(t, "send");
    expect(t.sends()).toHaveLength(2);
    expect(t.failures()).toEqual([
      { kind: "limit", n: 1 },
      { kind: "not_sent", n: 2 },
    ]);
  });

  test("when the count cannot be kept, nothing is sent", async () => {
    const t = setUp();
    t.db.exec("DROP TABLE mail_sends");
    expect(await password(t, "send")).toEqual({ status: 502, body: NOT_SENT });
    expect(t.sends()).toEqual([]);
  });

  test("emails that one.com sends are not counted here", async () => {
    const t = setUp(ONE_COM);
    t.sentBefore(20, 1);
    expect((await t.start()).status).toBe(202);
  });
});

test("an address Microsoft refuses is counted apart from settings that are wrong", async () => {
  const t = setUp(SETTINGS, (url) =>
    url.startsWith(GRAPH)
      ? Response.json(
          {
            error: {
              code: "ErrorInvalidRecipients",
              message: "maria@shop.example is not valid",
            },
          },
          { status: 400 },
        )
      : undefined,
  );
  expect(await t.start()).toEqual({ status: 502, body: NOT_SENT });
  expect(t.failures()).toEqual([{ kind: "address", n: 1 }]);
  expect(t.log.join()).toContain("HTTP 400");
  expect(t.log.join()).not.toContain("maria");
});

test("a wrong trial code is answered the same whether or not a trial was used", async () => {
  const t = setUp();
  await t.start();
  expect((await confirm(t, codeIn(t.sends()[0]))).status).toBe(200);
  const tries = async (email: string, install: string) => {
    expect((await t.start(email, install)).status).toBe(202);
    const answers = [];
    for (let turn = 0; turn < 6; turn++)
      answers.push(
        await t.post("/checkin/trial/", {
          action: "confirm",
          email,
          installId: install,
          code: "000000",
        }),
      );
    return answers;
  };
  const fresh = await tries(
    "new@new.example",
    "9a0b1c2d-0000-4000-8000-0000000000e1",
  );
  expect(fresh.map((one) => one.body.code)).toEqual([
    ...Array(5).fill("wrong"),
    "expired",
  ]);
  t.clock.now += 61;
  // The same address, somebody else of that company, and an address that asks on the same computer.
  expect(
    await tries("maria@shop.example", "9a0b1c2d-0000-4000-8000-0000000000e2"),
  ).toEqual(fresh);
  expect(
    await tries("nikos@shop.example", "9a0b1c2d-0000-4000-8000-0000000000e3"),
  ).toEqual(fresh);
  expect(await tries("x@elsewhere.example", INSTALL)).toEqual(fresh);
});

describe("no clear answer", () => {
  const unclear: Array<[string, () => Response | Error]> = [
    ["the connection is lost", () => new TypeError("connection reset")],
    ["it takes too long", () => new DOMException("late", "TimeoutError")],
    ["the server fails", () => new Response("{}", { status: 503 })],
    ["the request timed out there", () => new Response("{}", { status: 408 })],
  ];
  for (const [name, answer] of unclear)
    test(`${name}: counted as sent, and sent once only`, async () => {
      const t = setUp({ ...SETTINGS, ...ONE_COM }, (url) =>
        url.startsWith(GRAPH) ? answer() : undefined,
      );
      expect((await t.start()).status).toBe(202);
      expect(t.sends()).toHaveLength(1);
      expect(t.asked.some((one) => one.url === ONE_COM.mail_url)).toBe(false);
      expect(t.failures()).toEqual([{ kind: "unclear", n: 1 }]);
      expect(t.log.join()).not.toMatch(/maria|shop|\d{6}/);
      // It may have arrived: its code works.
      expect((await confirm(t, codeIn(t.sends()[0]))).status).toBe(200);
    });
});

describe("through blackark.uk's mail/", () => {
  test("what it says it did not send is a failure; anything else unclear is not", async () => {
    const answers: Array<[Response | Error, number, string | null]> = [
      [Response.json({ sent: true }), 202, null],
      [
        Response.json({ error: "x", sent: false }, { status: 502 }),
        502,
        "not_sent",
      ],
      [new Response("Bad gateway", { status: 502 }), 202, "unclear"],
      [new TypeError("reset"), 202, "unclear"],
      [
        Response.json({ error: "Not signed." }, { status: 403 }),
        502,
        "not_sent",
      ],
      // one.com without its secret has taken nothing; another 503 may come from anywhere.
      [
        Response.json({ error: "Not configured." }, { status: 503 }),
        502,
        "not_sent",
      ],
      [new Response("Busy", { status: 503 }), 202, "unclear"],
      // Taken once already: that one may have been sent.
      [
        Response.json({ error: "Already taken." }, { status: 409 }),
        202,
        "unclear",
      ],
    ];
    for (const [given, status, kind] of answers) {
      const t = setUp(ONE_COM, () => given);
      expect((await t.start()).status).toBe(status);
      expect(t.asked).toHaveLength(1);
      expect(t.failures()).toEqual(kind ? [{ kind, n: 1 }] : []);
      if (given instanceof Response && kind)
        expect(t.log.join()).toContain(`answered ${given.status}`);
    }
    const unset = setUp({});
    expect((await unset.start()).status).toBe(502);
  });
});
