import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EL } from "../../shared/i18n/el";

/**
 * The service worker's part in answering a digital employee's request (v0.1.79), against stand-ins
 * for a browser. The same worker against the real server is in
 * server/tests/approval-notifications.integration.test.ts.
 *
 * What is protected: which buttons a notification has; that an answer is one call to this site with
 * the person's own session and nothing that works without it; that every way it can end says so on
 * the screen and leads to the request; and that a request decided elsewhere is taken back.
 */

const source = readFileSync(
  join(import.meta.dir, "..", "public", "sw.js"),
  "utf8",
);
const ORIGIN = "https://ark.example";
const CHROME = "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537 Chrome/140";
const SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605 Safari/604";
const SEEN = "a".repeat(64);
const PLACE = "/approvals?request=apr_1";

type Shown = {
  title: string;
  options: {
    body: string;
    tag?: string;
    silent?: boolean;
    actions?: { action: string; title: string }[];
    data: { url: string; request?: { id: string; seen?: string } };
  };
};

function load(
  options: {
    answer?: (path: string, init: RequestInit) => Promise<Response>;
    language?: "en" | "el";
    agent?: string;
    window?: { visible: boolean; navigate?: () => Promise<unknown> };
    /** The browser refuses to open a window. */
    blocked?: boolean;
    noList?: boolean;
    /** The page noted that somebody signed out here (src/lib/push/device.ts). */
    signedOut?: boolean;
  } = {},
) {
  const handlers: Record<string, (event: unknown) => void> = {};
  /** What is on the device now, by tag, as a browser keeps it. */
  const up = new Map<string, Shown>();
  const shown: Shown[] = [];
  const opened: string[] = [];
  const calls: { path: string; init: RequestInit }[] = [];
  const self = {
    location: { origin: ORIGIN },
    navigator: { userAgent: options.agent ?? CHROME },
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      handlers[type] = handler;
    },
    clients: {
      matchAll: async () =>
        options.window
          ? [
              {
                url: `${ORIGIN}/`,
                visibilityState: options.window.visible ? "visible" : "hidden",
                navigate:
                  options.window.navigate ??
                  (async (to: string) => {
                    opened.push(`moved ${to}`);
                    return null;
                  }),
                focus: async () => undefined,
              },
            ]
          : [],
      openWindow: async (to: string) => {
        if (options.blocked) throw new Error("not allowed");
        opened.push(to);
      },
    },
    registration: {
      ...(options.noList
        ? {}
        : {
            getNotifications: async ({ tag }: { tag: string }) =>
              up.has(tag) ? [{ close: () => up.delete(tag) }] : [],
          }),
      showNotification: async (title: string, given: Shown["options"]) => {
        shown.push({ title, options: given });
        up.set(given.tag ?? "", { title, options: given });
      },
    },
  };
  const caches = {
    open: async () => ({
      match: async (key: string) =>
        key === "/__ark/hide-requests"
          ? options.signedOut
            ? new Response("1")
            : undefined
          : options.language
            ? new Response(options.language)
            : undefined,
    }),
  };
  const fetchFn = async (path: string, init: RequestInit) => {
    calls.push({ path, init });
    return options.answer
      ? options.answer(path, init)
      : Response.json({ approval: { status: "approved" } });
  };
  new Function("self", "caches", "fetch", source)(self, caches, fetchFn);
  const run = async (type: string, event: Record<string, unknown>) => {
    const work: Promise<unknown>[] = [];
    handlers[type]?.({
      ...event,
      waitUntil: (one: Promise<unknown>) => work.push(one),
    });
    await Promise.all(work);
  };
  return {
    up,
    shown,
    opened,
    calls,
    push: (payload: unknown) => run("push", { data: { json: () => payload } }),
    press: (action: string, tag = "request-apr_1") => {
      const on = up.get(tag);
      return run("notificationclick", {
        action,
        notification: { close: () => up.delete(tag), ...on?.options },
      });
    },
  };
}

const asks = (request: Record<string, unknown> = {}) => ({
  title: "Ana asks for your approval",
  body: "Change this memory",
  el: { title: "Ana: ζητά την έγκρισή σας", body: "Αλλαγή ανάμνησης" },
  url: PLACE,
  tag: "request-apr_1",
  request: { id: "apr_1", ...request },
});
const FULL = { seen: SEEN, approve: true, decline: true };
const settled = {
  title: "Request approved",
  body: "Nothing more is needed from you.",
  el: { title: "Το αίτημα εγκρίθηκε", body: "Δεν χρειάζεται κάτι άλλο." },
  tag: "request-apr_1",
  request: { id: "apr_1", settled: true },
};

describe("the buttons", () => {
  const buttons = async (request: Record<string, unknown>) => {
    const worker = load();
    await worker.push(asks(request));
    return worker.shown[0]?.options.actions?.map((one) => one.action);
  };

  test("Approve only where the server says so, and Open wherever it does not", async () => {
    expect(await buttons(FULL)).toEqual(["approve", "decline"]);
    expect(await buttons({ seen: SEEN, decline: true })).toEqual([
      "open",
      "decline",
    ]);
    expect(await buttons({})).toEqual(["open"]);
    // Anything that is not exactly a yes is a no, and there is no answer without the mark.
    expect(await buttons({ seen: SEEN, approve: "yes" })).toEqual(["open"]);
    expect(await buttons({ approve: true, decline: true })).toEqual(["open"]);
  });

  test("in the language the page was set to", async () => {
    const worker = load({ language: "el" });
    await worker.push(asks(FULL));
    expect(worker.shown[0]?.title).toBe("Ana: ζητά την έγκρισή σας");
    expect(worker.shown[0]?.options.body).toBe("Αλλαγή ανάμνησης");
    expect(worker.shown[0]?.options.actions?.map((one) => one.title)).toEqual([
      "Έγκριση",
      "Απόρριψη",
    ]);
  });

  test("after signing out here, no details and no answer, even if the server never heard of it", async () => {
    for (const language of ["en", "el"] as const) {
      const worker = load({ signedOut: true, language });
      await worker.push(asks(FULL));
      const [one] = worker.shown;
      expect(one?.title).toBe(
        language === "en"
          ? "A request is waiting for you"
          : (EL["A request is waiting for you"] as string),
      );
      expect(one?.options.actions?.map((each) => each.action)).toEqual([
        "open",
      ]);
      expect(one?.options.data.request).toBeUndefined();
      expect(JSON.stringify(one)).not.toMatch(/Ana|memory|ανάμνησης/);
      await worker.press("approve");
      expect(worker.calls).toEqual([]);
      expect(worker.opened).toEqual([PLACE]);
    }
  });

  test("Open, or a tap where there are no buttons, goes to that request and answers nothing", async () => {
    for (const action of ["open", ""]) {
      const worker = load({ agent: SAFARI });
      await worker.push(asks(FULL));
      await worker.press(action);
      expect(worker.opened).toEqual([PLACE]);
      expect(worker.calls).toEqual([]);
    }
  });

  test("a window that cannot be moved is not the end of it: another is opened", async () => {
    const worker = load({
      window: {
        visible: true,
        navigate: async () => {
          throw new TypeError("not controlled");
        },
      },
    });
    await worker.push(asks());
    await worker.press("open");
    expect(worker.opened).toEqual([PLACE]);
  });
});

describe("the answer", () => {
  test("is one call to this site, with this browser's session and the mark of what was shown", async () => {
    for (const [action, path] of [
      ["approve", "/api/approvals/apr_1/approve"],
      ["decline", "/api/approvals/apr_1/reject"],
    ] as const) {
      const worker = load();
      await worker.push(asks(FULL));
      await worker.press(action);
      expect(worker.calls).toHaveLength(1);
      const [call] = worker.calls;
      expect(call?.path).toBe(path);
      expect(call?.init).toMatchObject({
        method: "POST",
        credentials: "same-origin",
        mode: "same-origin",
        redirect: "error",
        cache: "no-store",
        body: JSON.stringify({ seen: SEEN }),
      });
      // Nothing that could stand in for the session.
      expect(call?.init.headers).toEqual({
        "content-type": "application/json",
      });
      expect(worker.opened).toEqual([]);
    }
  });

  test("pressed twice while it travels, it is sent once", async () => {
    let finish = () => {};
    const worker = load({
      answer: () =>
        new Promise((resolve) => {
          finish = () =>
            resolve(Response.json({ approval: { status: "approved" } }));
        }),
    });
    await worker.push(asks(FULL));
    const on = worker.up.get("request-apr_1");
    const first = worker.press("approve");
    await new Promise((resolve) => setTimeout(resolve, 5));
    // While it travels there are no buttons left to press; one already pressed changes nothing.
    expect(worker.up.get("request-apr_1")?.options.actions).toBeUndefined();
    expect(worker.up.get("request-apr_1")?.title).toBe("Sending your answer…");
    if (on) worker.up.set("request-apr_1", on);
    await worker.press("approve");
    finish();
    await first;
    expect(worker.calls).toHaveLength(1);
  });

  test("a notification without the mark, whatever was pressed, only opens the request", async () => {
    const worker = load();
    await worker.push(asks());
    await worker.press("approve");
    expect(worker.calls).toEqual([]);
    expect(worker.opened).toEqual([PLACE]);
  });
});

describe("every way it can end is said, and leads to the request", () => {
  const json = (status: number, body: unknown) => async () =>
    Response.json(body, { status });
  const endings: [
    string,
    (path: string, init: RequestInit) => Promise<Response>,
    string,
    RegExp,
  ][] = [
    [
      "approved",
      json(200, { approval: { status: "approved", result: "secret" } }),
      "Request approved",
      /Nothing more/,
    ],
    [
      "declined",
      json(200, { approval: { status: "rejected" } }),
      "Request declined",
      /Nothing was done/,
    ],
    [
      "approved, and failed",
      json(200, { approval: { status: "failed", result: "secret" } }),
      "Approved, but it could not be carried out",
      /see why/,
    ],
    [
      "decided already, or expired",
      json(409, { error: "x" }),
      "Nothing was done",
      /no longer waiting/,
    ],
    [
      "not theirs, or deleted",
      json(404, { error: "x" }),
      "Nothing was done",
      /no longer waiting/,
    ],
    [
      "changed",
      json(409, { error: "x", code: "changed" }),
      "Nothing was done",
      /has changed/,
    ],
    [
      "not to be approved here",
      json(409, { error: "x", code: "open_app" }),
      "Nothing was done",
      /in Ark/,
    ],
    ["session expired", json(401, {}), "Sign in to answer", /Sign in to Ark/],
    ["not allowed in", json(403, {}), "Sign in to answer", /Sign in to Ark/],
    [
      "a server error",
      json(500, {}),
      "Your answer may not have arrived",
      /whether the request/,
    ],
    [
      "a page from some network in the way",
      async () => new Response("<html>Wi-Fi sign-in</html>"),
      "Your answer may not have arrived",
      /whether the request/,
    ],
    [
      "no connection",
      async () => {
        throw new TypeError("offline");
      },
      "Your answer may not have arrived",
      /whether the request/,
    ],
  ];

  for (const [name, answer, title, body] of endings) {
    test(name, async () => {
      const worker = load({ answer });
      await worker.push(asks(FULL));
      await worker.press("approve");
      expect(worker.calls).toHaveLength(1);
      // One notification on the device, saying it, with no buttons and nothing of what was asked.
      expect([...worker.up.keys()]).toEqual(["request-apr_1"]);
      const last = worker.up.get("request-apr_1");
      expect(last?.title).toBe(title);
      expect(last?.options.body).toMatch(body);
      expect(last?.options.actions).toBeUndefined();
      expect(last?.options.data).toEqual({ url: PLACE });
      expect(JSON.stringify(last)).not.toContain("secret");
      expect(worker.opened).toEqual(
        title === "Sign in to answer" ? [PLACE] : [],
      );

      const greek = load({ answer, language: "el" });
      await greek.push(asks(FULL));
      await greek.press("approve");
      for (const one of greek.shown) {
        expect(one.title).toMatch(/[α-ω]/);
        expect(one.options.body).toMatch(/[α-ω]/);
      }
    });
  }

  test("an expired session in a browser that will not open the app still says where to go", async () => {
    const worker = load({ answer: json(401, {}), blocked: true });
    await worker.push(asks(FULL));
    await worker.press("approve");
    expect(worker.up.get("request-apr_1")?.title).toBe("Sign in to answer");
  });

  test("the worker's Greek is the app's own Greek where both say the same", () => {
    const table = source.slice(
      source.indexOf("const REQUESTS_EL = {"),
      source.indexOf("};", source.indexOf("const REQUESTS_EL = {")) + 1,
    );
    const words = new Function(
      `${table.replace("const REQUESTS_EL =", "return")}`,
    )() as Record<string, string>;
    expect(Object.keys(words).length).toBeGreaterThan(10);
    for (const text of [
      "Request approved",
      "Request declined",
      "Nothing more is needed from you.",
      "Nothing was done. Nothing more is needed from you.",
      "Approved, but it could not be carried out",
      "Open Ark to see why.",
      "A request is waiting for you",
      "Open Ark to read it and answer.",
    ])
      expect(words[text]).toBe(EL[text] as string);
  });
});

describe("decided somewhere else", () => {
  test("the notification that asked is replaced, without a sound", async () => {
    const worker = load();
    await worker.push(asks(FULL));
    await worker.push(settled);
    expect([...worker.up.keys()]).toEqual(["request-apr_1"]);
    const now = worker.up.get("request-apr_1");
    expect(now?.title).toBe("Request approved");
    expect(now?.options.silent).toBe(true);
    expect(now?.options.actions).toBeUndefined();
  });

  test("with the app in front of the person it is closed and nothing is shown", async () => {
    const worker = load({ window: { visible: true } });
    await worker.push(asks(FULL));
    await worker.push(settled);
    expect(worker.up.size).toBe(0);
    expect(worker.shown).toHaveLength(1);
  });

  test("where it was already cleared, quiet lines take each other's place", async () => {
    for (const noList of [false, true]) {
      const worker = load({ noList });
      await worker.push(settled);
      await worker.push({
        ...settled,
        request: { id: "apr_2", settled: true },
      });
      expect([...worker.up.keys()]).toEqual(["requests-decided"]);
      expect(worker.shown.every((one) => one.options.silent)).toBe(true);
    }
  });

  test("Safari always shows something, or it would stop the notifications", async () => {
    const worker = load({ agent: SAFARI, window: { visible: true } });
    await worker.push(asks(FULL));
    await worker.push(settled);
    expect(worker.shown).toHaveLength(2);
  });

  test("an old notification answered after that runs nothing twice: the server's no is said", async () => {
    const worker = load({
      answer: async () => Response.json({}, { status: 409 }),
    });
    await worker.push(asks(FULL));
    await worker.press("approve");
    expect(worker.up.get("request-apr_1")?.title).toBe("Nothing was done");
  });
});
