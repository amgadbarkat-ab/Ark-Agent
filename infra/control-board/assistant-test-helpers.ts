/** For the tests of the support assistant: a board with cases, its key, and a program that uses it. */
import { randomBytes, randomUUID } from "node:crypto";
import { assistantCases } from "./assistant-cases";
import { readAudit } from "./audit";
import { casesExtension } from "./cases";
import {
  appIntake,
  type MailMessage,
  pollMailbox,
  signIntake,
  standInMailbox,
} from "./intake";
import { appReplies, type OutgoingMail, type ReplyMailer } from "./replies";
import type { Sql } from "./sql";
import { Browser, ORIGIN, type TestBoard, testBoard } from "./test-helpers";

const SECRET = "intake-secret-for-tests-0123456789abcdef";
export const INSTALL = "aaaa1111-0000-4000-8000-000000000001";

let current: TestBoard | null = null;
export function closeBoard() {
  current?.cleanup();
  current = null;
}

/** A mailer that keeps what it was asked to send, or fails like a refused Graph call. */
export function mailbox(fail = false): ReplyMailer & { sent: OutgoingMail[] } {
  const sent: OutgoingMail[] = [];
  return {
    sent,
    async send(mail) {
      sent.push(mail);
      if (!fail) return;
      const error = new Error("sendMail refused (HTTP 403)");
      error.name = "GraphError";
      throw error;
    },
  };
}

export async function setup(
  options: {
    mailer?: ReplyMailer | null;
    /** Runs after a reply has its place and before its email goes out. */
    beforeEmail?: () => Promise<unknown>;
  } = {},
) {
  const mailer = options.mailer ?? null;
  const t = await testBoard((sql, clock) => {
    const now = () => clock.now;
    const watched: Sql = {
      ...sql,
      async run(query, ...params) {
        const done = await sql.run(query, ...params);
        if (query.includes("INTO case_reply_claims"))
          await options.beforeEmail?.();
        return done;
      },
    };
    return [
      casesExtension(sql, { mailer }),
      appIntake(sql, { secret: SECRET, now }),
      appReplies(sql, { secret: SECRET, now }),
      assistantCases(watched, { mailer, now }),
    ];
  });
  current = t;
  await t.addAccount("maria", "owner");
  const browser = t.browser();
  await browser.signIn("maria", t.code("maria"));
  const csrf = Browser.csrfFrom((await browser.get("/")).text);
  const press = (fields: Record<string, string>) =>
    browser.post("/keys", { csrf, ...fields });
  const make = async (kind = "cases", name = "support desk") =>
    (await press({ action: "make", kind, name })).text.match(
      /arkboard_(?:ro|cs)_[A-Za-z0-9_-]{43}/,
    )?.[0] ?? "";
  await press({ action: "cases-on" });
  const key = await make();

  const ask = async (
    method: string,
    path: string,
    bearer: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    const answer = await t.board.fetch(
      new Request(ORIGIN + path, {
        method,
        headers: {
          authorization: `Bearer ${bearer}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...headers,
        },
        ...(body === undefined
          ? {}
          : {
              body:
                typeof body === "string" || body instanceof ReadableStream
                  ? body
                  : JSON.stringify(body),
            }),
      }),
      "198.51.100.9",
    );
    const text = await answer.text();
    return {
      status: answer.status,
      type: answer.headers.get("content-type"),
      text,
      // biome-ignore lint/suspicious/noExplicitAny: whatever JSON came back.
      body: (text.startsWith("{") ? JSON.parse(text) : null) as any,
    };
  };
  /** The program opens one case. */
  const open = async (number: number, main = key): Promise<string> =>
    (await ask("POST", `/operator/cases/${number}/access`, main)).body
      ?.access ?? "";
  const held = new Map<string, Promise<string>>();
  /** What the assistant was given for this case; a new one when it has run out. */
  const accessTo = (number: number) => {
    const name = `${number} ${Math.floor(t.clock.now / 3_600_000)}`;
    const token = held.get(name) ?? open(number);
    held.set(name, token);
    return token;
  };
  /** The program with its key on the list; on a case the assistant, with that case's access. */
  const call = async (
    method: string,
    path: string,
    body?: unknown,
    over: { key?: string; headers?: Record<string, string> } = {},
  ) => {
    const number = /^\/operator\/cases\/(\d+)(?!.*\/access)/.exec(path)?.[1];
    const bearer = over.key ?? (number ? await accessTo(Number(number)) : key);
    return ask(method, path, bearer, body, over.headers);
  };
  const signed = (path: string, value: unknown) => {
    const body = JSON.stringify(value);
    const time = String(Math.floor(t.clock.now / 1000));
    const nonce = randomBytes(18).toString("base64url");
    return t.board.fetch(
      new Request(ORIGIN + path, {
        method: "POST",
        headers: {
          "x-ark-time": time,
          "x-ark-nonce": nonce,
          "x-ark-signature": signIntake(SECRET, time, nonce, body),
        },
        body,
      }),
    );
  };
  /** A case from the app, as blackark.uk forwards it. */
  const fromApp = (over: Record<string, unknown> = {}) =>
    signed("/intake/app", {
      requestId: randomUUID(),
      customerId: "kafeneio-papadopoulos",
      installId: INSTALL,
      appVersion: "0.1.80",
      language: "en",
      subject: "Gmail stopped",
      message: "It says I must sign in again.",
      urgent: false,
      plan: "paid",
      diagnostics: null,
      replyEmail: "maria@shop.example",
      ...over,
    });
  const mail = (
    id: string,
    subject: string,
    text: string,
    from: string,
    over: Partial<MailMessage> = {},
  ) =>
    pollMailbox(
      t.sql,
      standInMailbox([
        {
          id,
          from,
          to: ["support@blackark.uk"],
          cc: [],
          subject,
          text,
          check: "passed",
          ...over,
        },
      ]),
      t.clock.now,
    );
  const rows = async () => (await readAudit(t.sql, 100, 0)).reverse();
  return {
    t,
    browser,
    csrf,
    press,
    make,
    key,
    ask,
    open,
    call,
    signed,
    fromApp,
    mail,
    rows,
  };
}
