/**
 * A new password with a code sent to the person's registered email (v0.1.80).
 *
 * THE CODE LIVES HERE. ArkAgent runs on the customer's own computer and has no mail of its own, so
 * blackark.uk posts the email (`blackarkPasswordMail`). It only posts it: the code is made here, kept
 * here as a keyed hash, and checked here, so nothing blackark.uk answers can let anybody in.
 *
 * NOBODY LEARNS WHO IS REGISTERED. Whether BlackArk can send is asked first, whoever the code is for; the
 * answer goes out before the address is looked up; and an address that is not registered gets a code too,
 * one that is sent to nobody, so typing codes is answered the same. The email goes only to the address
 * registered here.
 *
 * THE ADMINISTRATOR'S OWN is reset only in ArkAgent's own window on the main computer, as the
 * administrator's account is made only there (accounts/team-routes.ts). Asked for from anywhere else, the
 * address is treated and answered as one that is not registered. Staff reset theirs on every page.
 *
 * Eight digits, ten minutes, five tries, once, and only with the request it was made for. Kept in
 * memory, like the wrong-password lock (attempts.ts): a desktop ArkAgent is one server process, and a
 * restart only means asking for a new code. The code and the password are never logged or answered.
 */
import {
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import { type Context, Hono } from "hono";
import { z } from "zod";
import type { TeamService } from "../accounts/team";
import type { Database } from "../db/client";
import { createLimiter } from "../rate-limit";
import { installIdentity } from "../trial/install-proof";

export const DEFAULT_PASSWORD_MAIL_URL =
  "https://blackark.uk/checkin/password/";
const CODE_MS = 10 * 60_000;
const CODE_TRIES = 5;
const HOUR = 60 * 60_000;
/** Codes waiting at most; past it the oldest go, which only means asking again. */
const MAX_PENDING = 1_000;

type Language = "el" | "en";

/** Whether BlackArk can send for this install: `inactive` is an install not activated yet. */
export type MailReady =
  | "ready"
  | "inactive"
  | "busy"
  | "offline"
  | "unavailable";

export type PasswordMail = {
  ready(): Promise<MailReady>;
  send(message: {
    email: string;
    code: string;
    language: Language;
  }): Promise<void>;
};

/**
 * Where a request came from: ArkAgent's own window on this computer (`window`: it carries the set-up
 * secret the desktop gives that window alone), anything else on this computer, or a staff computer over
 * the office network or the relay.
 */
export type Asker = { scope: "window" | "local" | "office"; who: string };

type Refusal = { ok: false; status: 400 | 409 | 429 | 503; code: string };
const refuse = (status: Refusal["status"], code: string): Refusal => ({
  ok: false,
  status,
  code,
});

/** What a person reads for each refusal. */
const SENTENCES: Record<string, string> = {
  email: "Write a valid email address.",
  offline:
    "BlackArk could not be reached, so no code was sent. Check the internet connection of the computer ArkAgent runs on, then try again.",
  unavailable:
    "Codes cannot be sent by email right now. Try again later, or contact BlackArk support.",
  inactive:
    "This ArkAgent is not activated yet, so it cannot send codes by email. Contact BlackArk support.",
  busy: "Too many tries. Wait an hour and try again.",
  too_many: "Too many tries. Wait an hour and try again.",
  too_many_codes:
    "Too many codes for this email today. Use the last one you received, or try again tomorrow.",
  password: "The password must be 10 to 128 characters.",
  wrong: "That code is not right. Check the email and try again.",
  expired: "This code has run out. Ask for a new one.",
};

export function createPasswordReset(dependencies: {
  team: Pick<TeamService, "accountOf" | "resetPassword">;
  mail: PasswordMail;
  now?: () => number;
  audit?: (event: {
    eventType:
      | "team.password_code_sent"
      | "team.password_reset"
      | "session.refused";
    userId: string;
    via: Asker["scope"];
  }) => Promise<void>;
  /** The person's wrong-password lock, lifted. */
  onReset?: (person: { userId: string; email: string }) => void;
}) {
  const { team, mail } = dependencies;
  const now = dependencies.now ?? Date.now;
  const key = randomBytes(32);
  const pending = new Map<
    string,
    {
      email: string;
      hash: Buffer;
      until: number;
      tries: number;
      /** Whose, once looked up; null: nobody's, and every code is wrong. */
      person: { userId: string; role: "admin" | "subprofile" } | null;
    }
  >();
  const asks = createLimiter(10, HOUR);
  const confirms = createLimiter(30, HOUR);
  /** Everybody on the office network together, so they never use up what blackark.uk allows here. */
  const officeAsks = createLimiter(15, HOUR);
  /**
   * Codes a day for one address, counted apart by where they are asked for, as wrong passwords are:
   * nothing else can use up what the person has in ArkAgent's own window.
   */
  const codes = {
    window: createLimiter(5, 24 * HOUR),
    local: createLimiter(3, 24 * HOUR),
    office: createLimiter(3, 24 * HOUR),
  };
  const mayReset = (role: "admin" | "subprofile", asker: Asker) =>
    role !== "admin" || asker.scope === "window";

  const hashOf = (request: string, email: string, code: string) =>
    createHmac("sha256", key).update(`${request}|${email}|${code}`).digest();

  function log(type: string, error: unknown) {
    console.error(
      JSON.stringify({
        type,
        error: error instanceof Error ? error.message : "unknown",
      }),
    );
  }
  const audit = (
    event: Parameters<NonNullable<typeof dependencies.audit>>[0],
  ) =>
    void dependencies
      .audit?.(event)
      .catch((error) => log("password-reset-audit-failed", error));

  return {
    async start(
      input: { email: string; language: Language },
      asker: Asker,
    ): Promise<{ ok: true; request: string } | Refusal> {
      const who = `${asker.scope}:${asker.who}`;
      if (!asks(who, now())) return refuse(429, "too_many");
      if (asker.scope === "office" && !officeAsks("office", now()))
        return refuse(429, "too_many");
      const ready = await mail.ready();
      if (ready !== "ready")
        return refuse(
          ready === "busy" ? 429 : ready === "inactive" ? 409 : 503,
          ready,
        );
      const { email } = input;
      if (!codes[asker.scope](email, now()))
        return refuse(429, "too_many_codes");

      const request = randomBytes(24).toString("base64url");
      const code = String(randomInt(0, 100_000_000)).padStart(8, "0");
      const entry = {
        email,
        hash: hashOf(request, email, code),
        until: now() + CODE_MS,
        tries: 0,
        person: null as { userId: string; role: "admin" | "subprofile" } | null,
      };
      for (const [id, one] of pending)
        if (one.until <= now() || pending.size >= MAX_PENDING)
          pending.delete(id);
      pending.set(request, entry);

      // After the answer, so how long this takes says nothing about the address.
      setTimeout(async () => {
        try {
          const account = await team.accountOf(email);
          if (!account || !mayReset(account.role, asker)) return;
          entry.person = account;
          await mail.send({
            email: account.email,
            code,
            language: input.language,
          });
          audit({
            eventType: "team.password_code_sent",
            userId: account.userId,
            via: asker.scope,
          });
        } catch (error) {
          log("password-code-not-sent", error);
        }
      }, 0);
      return { ok: true, request };
    },

    async confirm(
      input: {
        request: string;
        email: string;
        code: string;
        password: string;
      },
      asker: Asker,
    ): Promise<{ ok: true; email: string } | Refusal> {
      if (!confirms(`${asker.scope}:${asker.who}`, now()))
        return refuse(429, "too_many");
      if (input.password.length < 10 || input.password.length > 128)
        return refuse(400, "password");
      const entry = pending.get(input.request);
      if (
        !entry ||
        entry.until <= now() ||
        entry.email !== input.email ||
        entry.tries >= CODE_TRIES
      )
        return refuse(400, "expired");
      // The try is taken before the code is looked at, so many at once are still five.
      entry.tries += 1;
      const right = timingSafeEqual(
        entry.hash,
        hashOf(input.request, input.email, input.code.replace(/\D+/g, "")),
      );
      const { person } = entry;
      if (!right || !person || !mayReset(person.role, asker)) {
        if (person)
          audit({
            eventType: "session.refused",
            userId: person.userId,
            via: asker.scope,
          });
        return refuse(400, "wrong");
      }
      const { userId } = person;
      // Once: this code and every other one waiting for the same person.
      for (const [id, one] of pending)
        if (one.person?.userId === userId) pending.delete(id);
      if (!(await team.resetPassword(userId, input.password)))
        return refuse(400, "expired");
      dependencies.onReset?.({ userId, email: input.email });
      audit({ eventType: "team.password_reset", userId, via: asker.scope });
      return { ok: true, email: input.email };
    },

    /** Every code waiting for this person stops working: their password was just set another way. */
    forget(person: { userId: string; email: string }) {
      const address = person.email.toLowerCase();
      for (const [id, one] of pending)
        if (one.person?.userId === person.userId || one.email === address)
          pending.delete(id);
    },
  };
}

export type PasswordReset = ReturnType<typeof createPasswordReset>;

const email = z.string().trim().toLowerCase().email().max(254);
const startBody = z.strictObject({
  email,
  language: z.enum(["el", "en"]).default("el"),
});
const confirmBody = z.strictObject({
  request: z.string().max(64),
  email,
  code: z.string().max(40),
  password: z.string().max(1_000),
});

/**
 * Mounted before sign-in, at `/api/team/password-reset`: `POST /` {email, language} answers `request`,
 * and `POST /confirm` {request, email, code, password} sets the password. Nobody is signed in by it.
 */
export function passwordResetRoutes(
  reset: PasswordReset,
  askerOf: (context: Context) => Asker,
) {
  const app = new Hono();
  const refused = (context: Context, refusal: Refusal) =>
    context.json(
      { error: SENTENCES[refusal.code], code: refusal.code },
      refusal.status,
    );
  app.post("/", async (context) => {
    const parsed = startBody.safeParse(
      await context.req.json().catch(() => null),
    );
    if (!parsed.success) return refused(context, refuse(400, "email"));
    const answer = await reset.start(parsed.data, askerOf(context));
    return answer.ok
      ? context.json({ request: answer.request })
      : refused(context, answer);
  });
  app.post("/confirm", async (context) => {
    const parsed = confirmBody.safeParse(
      await context.req.json().catch(() => null),
    );
    if (!parsed.success) return refused(context, refuse(400, "expired"));
    const answer = await reset.confirm(parsed.data, askerOf(context));
    return answer.ok
      ? context.json({ email: answer.email })
      : refused(context, answer);
  });
  return app;
}

/** blackark.uk's password/, asked with this install's own proof, as its other calls are. */
export function blackarkPasswordMail(
  database: Database,
  options: { url?: string; send?: typeof fetch } = {},
): PasswordMail {
  const url = options.url ?? DEFAULT_PASSWORD_MAIL_URL;
  const send = options.send ?? fetch;
  /** The status, or null when there is no install proof yet. */
  async function post(body: Record<string, unknown>): Promise<number | null> {
    const who = await installIdentity(database);
    if (!who) return null;
    const response = await send(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...who, ...body }),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    await response.body?.cancel();
    return response.status;
  }
  return {
    async ready() {
      try {
        const status = await post({ action: "check" });
        if (status === null) return "inactive";
        if (status === 200) return "ready";
        // Anything else, a 404 from a blackark.uk that does not have this yet included.
        return status === 429 ? "busy" : "unavailable";
      } catch {
        return "offline";
      }
    },
    async send(message) {
      const status = await post({ action: "send", ...message });
      if (status !== 202) throw new Error(`blackark.uk answered ${status}.`);
    },
  };
}
