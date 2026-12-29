/**
 * The BlackArk Control Board (#149): one `fetch(Request)` for the whole board. On Cloudflare it is
 * the Worker's fetch handler (worker.ts); in the tests and `dev.ts` it runs on Bun with a local
 * SQLite stand-in for D1, so the tests drive it exactly as a browser would.
 *
 * Every request is checked in this order:
 *  1. Cloudflare Access's signed header, when configured (always with FIRST_FACTOR=access);
 *  2. static files and `/healthz` (nothing about anyone);
 *  3. sign-in and setup links, protected by a pre-session CSRF cookie: the first factor (Access's
 *     email, or a passkey) and then the board's TOTP;
 *  4. everything else needs a live session; a POST also needs that session's CSRF token, and is
 *     refused when the browser says it came from another site;
 *  5. the role must allow the page or the action (roles.ts).
 * Every sign-in, refused or not, every sign-out, every page of data opened and every change goes
 * into the audit log.
 *
 * Nothing here fetches a source: the Cron Trigger does (cron.ts) and pages read its snapshots, so a
 * page stays within the Worker's 10 ms of CPU.
 */
import { Buffer } from "node:buffer";
import { timingSafeEqual } from "node:crypto";
import type { AccessCheck } from "./access";
import {
  type Account,
  activeOwners,
  addressKey,
  CONFIRMED_MS,
  clearFailures,
  completeSetup,
  confirmSession,
  createPendingAccount,
  disableAccount,
  endSession,
  failures,
  findAccount,
  findAccountByEmail,
  findAccountById,
  findPasskey,
  findSession,
  findSetupLink,
  finishSignIn,
  listAccounts,
  MAX_ADDRESS_FAILURES,
  MAX_FAILURES,
  MAX_SESSION_MS,
  newChallenge,
  newToken,
  recordFailure,
  resetAccount,
  type Session,
  setSignCount,
  takeChallenge,
  takeCode,
  validRole,
} from "./accounts";
import { appendAudit, countAudit, readAudit, viewedSince } from "./audit";
import { CSS } from "./board-css";
import { BRAND_ASSETS } from "./brand-assets";
import { type Html, html } from "./html";
import { type Lang, t } from "./i18n";
import { boardKeys } from "./keys";
import { openWork } from "./open-work";
import * as pages from "./pages";
import { can, canManage, type Permission } from "./roles";
import { readSnapshot, type Snapshot } from "./snapshots";
import type {
  CheckinExport,
  Health,
  RelayLine,
  SignerRecord,
  WorkItem,
} from "./sources";
import type { Sql } from "./sql";
import { ROLES } from "./store";
import type { BillingSnapshot } from "./stripe";
import {
  checkinDataStale,
  checkinDataUpdatedAt,
  customerRows,
  overview,
  type TimelineEvent,
  timeline,
} from "./summary";
import { otpauthUri } from "./totp";
import {
  BROWSER_SCRIPT,
  PasskeyError,
  randomChallenge,
  registrationOptions,
  signInOptions,
  verifyRegistration,
  verifySignIn,
} from "./webauthn";

export type FirstFactor = pages.FirstFactor;

/**
 * Everyday support work and signing out. EVERY other change, and a customer's training package, needs
 * the person to have proved who they are in the last 15 minutes (`CONFIRMED_MS`): a new action is
 * sensitive until it is named here.
 */
const EVERYDAY = /^\/(logout|cases(\/\d+)?|livechat\/[^/]+)$/;
/** Asks for a proof of its own each time (request-links.ts): one from before is not enough. */
const PROVES_ITSELF = /^\/request(\/options)?$/;
const sensitive = (method: string, path: string) =>
  method === "POST"
    ? !EVERYDAY.test(path) &&
      !PROVES_ITSELF.test(path) &&
      !path.startsWith("/confirm")
    : /^\/training\/[^/]+\/package$/.test(path);

/**
 * Pages that bring themselves up to date while somebody looks at them. Not the audit log (looking is
 * itself a row there), nor a page of actions, where a button must not change under the pointer.
 */
const REFRESHING =
  /^\/$|^\/(customers|cases|training|billing|numbers|servers|services|issues)$|^\/(customers|cases|training)\/(?!new$)[^/]+$/;
/** Sent by refresh.js. It can only take away: such a request does not keep a session alive. */
const REFRESH_HEADER = "x-board-refresh";

export type BoardOptions = {
  sql: Sql;
  /** "https://board.example.workers.dev": the address people open; the passkeys' relying party. */
  publicOrigin: string;
  firstFactor: FirstFactor;
  /** Cloudflare Access's signed header: required with `access`, optional extra with `passkey`. */
  access?: AccessCheck;
  now?: () => number;
  log?: (line: string) => void;
  /** Extra routes (cases, intake) tried after the board's own. */
  extensions?: Extension[];
};

export type Context = {
  request: Request;
  url: URL;
  lang: Lang;
  session: Session;
  frame: pages.Frame;
  now: number;
  form: URLSearchParams | null;
  audit: (
    action: string,
    target: string | null,
    outcome?: "ok" | "refused",
    detail?: string,
  ) => Promise<void>;
  refuse: () => Promise<Response>;
  snapshot: <T>(source: string) => Promise<Snapshot<T>>;
  /** The person's own proof for one thing only (`of`), whatever they proved a moment ago. */
  proof: {
    mode: FirstFactor;
    /** The passkey's challenge for it (webauthn.js). */
    options: (of: string) => Promise<Response>;
    /** Null when this form carries a good proof for it, or the page's words for why not. */
    check: (of: string) => Promise<{ error: string; status: number } | null>;
  };
};

export type Extension = {
  /** A response, or null when the path is not this extension's. */
  handle(context: Context): Promise<Response | null>;
  /** Extra timeline events for a customer (cases). */
  timeline?(customerId: string): Promise<TimelineEvent[]>;
  /** An extra section on a customer's page (their team and sub-profile orders), or null. */
  customerSection?(customerId: string, lang: Lang): Promise<Html | null>;
  /** A route needing no session (a signed machine endpoint), tried before the session check. */
  handlePublic?(request: Request, url: URL): Promise<Response | null>;
};

export const SESSION_COOKIE = "__Host-ark_board";
const PRE_COOKIE = "__Host-ark_board_pre";
const LANG_COOKIE = "ark_board_lang";
export const CUSTOMER_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{1,79}$/;
/** Not behind Cloudflare Access: Docker-style health, and the intake (and its replies) signed with its own secret. */
const ACCESS_EXEMPT = new Set([
  "/healthz",
  "/intake/app",
  "/intake/replies",
  "/intake/order",
  "/intake/team",
  "/intake/chat",
  "/intake/training",
]);

/** An address as a browser writes it. Anything else does not belong in a redirect. */
const PRINTABLE = /^[\x21-\x7e]+$/;

/**
 * The request link a person came with (request-links.ts), to go on to after the sign-in. Only that page of
 * this board, or null.
 */
function requestBack(path: string | null): string | null {
  return path &&
    path.length <= 2000 &&
    PRINTABLE.test(path) &&
    path.startsWith("/request?") &&
    new URLSearchParams(path.slice(path.indexOf("?"))).has("do")
    ? path
    : null;
}

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "strict-transport-security": "max-age=31536000",
  "x-robots-tag": "noindex, nofollow",
};

export function respond(
  body: string,
  status = 200,
  headers: Record<string, string> = {},
  cookies: string[] = [],
): Response {
  const out = new Headers({
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    ...SECURITY_HEADERS,
    ...headers,
  });
  for (const cookie of cookies) out.append("set-cookie", cookie);
  return new Response(body, { status, headers: out });
}

export function redirect(location: string, cookies: string[] = []): Response {
  return respond("", 303, { location }, cookies);
}

function json(body: unknown, status = 200, cookies: string[] = []): Response {
  return respond(
    JSON.stringify(body),
    status,
    { "content-type": "application/json" },
    cookies,
  );
}

function cookie(name: string, value: string, maxAgeSeconds: number): string {
  return `${name}=${value}; Path=/; Max-Age=${maxAgeSeconds}; Secure; HttpOnly; SameSite=Strict`;
}

function readCookies(request: Request): Map<string, string> {
  const jar = new Map<string, string>();
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0)
      jar.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }
  return jar;
}

function same(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  return (
    left.length > 0 &&
    left.length === right.length &&
    timingSafeEqual(left, right)
  );
}

function safeBack(path: string | null): string {
  return path?.startsWith("/") &&
    !path.startsWith("//") &&
    !path.includes("\\") &&
    PRINTABLE.test(path)
    ? path
    : "/";
}

export function createBoard(options: BoardOptions) {
  const sql = options.sql;
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line: string) => console.log(line));
  // The keys are the board's own; the rest is what this deployment has.
  const extensions = [
    ...(options.extensions ?? []),
    boardKeys(sql, now, () => services()),
  ];
  const origin = new URL(options.publicOrigin);
  const rpId = origin.hostname;
  if (options.firstFactor === "access" && !options.access) {
    throw new Error(
      "FIRST_FACTOR=access needs the Access team domain and AUD tag.",
    );
  }

  const audit = (
    actor: Pick<Account, "username" | "role"> | null,
    action: string,
    target: string | null,
    outcome: "ok" | "refused" = "ok",
    detail?: string,
  ) =>
    appendAudit(
      sql,
      {
        actor: actor?.username ?? null,
        role: actor?.role ?? null,
        action,
        target,
        outcome,
        detail,
      },
      now(),
    );

  async function services(): Promise<pages.ServiceRow[]> {
    const [checkin, relay, relayLines, signings, issues, billing] =
      await Promise.all([
        readSnapshot<CheckinExport>(sql, "checkins"),
        readSnapshot<Health>(sql, "relay"),
        readSnapshot<RelayLine[] | null>(sql, "relay-lines"),
        readSnapshot<SignerRecord | null>(sql, "signings"),
        readSnapshot<WorkItem[] | null>(sql, "issues"),
        readSnapshot<BillingSnapshot | null>(sql, "billing"),
      ]);
    const health = (snap: Snapshot<unknown>, connected: boolean): Health =>
      snap.checkedAt === null
        ? { up: null, detail: "not checked yet" }
        : snap.error
          ? { up: false, detail: snap.error }
          : connected
            ? {
                up: true,
                detail: "ok",
                ...(snap.ms !== undefined ? { ms: snap.ms } : {}),
              }
            : { up: null, detail: "not connected" };
    return [
      {
        name: "Check-in service (blackark.uk)",
        health: health(checkin, true),
        updatedAt: checkinDataUpdatedAt(checkin.value, checkin.fetchedAt),
      },
      {
        name: "Phone relay",
        health: relay.value ?? health(relay, true),
        updatedAt: relay.fetchedAt,
      },
      {
        name: "Phone relay lines",
        health: health(relayLines, relayLines.value !== null),
        updatedAt: relayLines.value === null ? null : relayLines.fetchedAt,
      },
      {
        name: "Licence signer",
        health: health(signings, signings.value !== null),
        updatedAt: signings.value === null ? null : signings.fetchedAt,
      },
      {
        name: "GitHub",
        health: health(issues, issues.value !== null),
        updatedAt: issues.value === null ? null : issues.fetchedAt,
      },
      {
        name: "Stripe",
        health: health(billing, billing.value !== null),
        updatedAt: billing.value === null ? null : billing.fetchedAt,
      },
    ];
  }

  function crossSite(request: Request): boolean {
    const site = request.headers.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") return true;
    const from = request.headers.get("origin");
    // A browser sends `Origin: null` on a form POST when the referrer policy hides the origin. It is
    // taken only when the browser also says, in `Sec-Fetch-Site`, that it came from the board.
    if (from === "null") return site !== "same-origin";
    return !!(from && from !== origin.origin);
  }

  async function readForm(request: Request): Promise<URLSearchParams | null> {
    if (request.method !== "POST") return null;
    const length = Number(request.headers.get("content-length") ?? "0");
    if (length > 65_536) return new URLSearchParams();
    return new URLSearchParams((await request.text()).slice(0, 65_536));
  }

  function preCsrf(jar: Map<string, string>): {
    value: string;
    cookies: string[];
  } {
    const existing = jar.get(PRE_COOKIE);
    if (existing && /^[A-Za-z0-9_-]{43}$/.test(existing))
      return { value: existing, cookies: [] };
    const value = newToken();
    return { value, cookies: [cookie(PRE_COOKIE, value, 3600)] };
  }

  /** The first factor, from a sign-in POST: who this is, or why not. */
  async function firstFactor(
    form: URLSearchParams,
    accessEmail: string | null,
    /** Whose challenge it must be: null for a sign-in, where nobody is known yet. */
    challengeOf: number | null = null,
    /** What the challenge must be for (`proofOf`). */
    challengeFor = "",
  ): Promise<{
    account: Account | null;
    reason?: string;
    credential?: { id: string; count: number };
  }> {
    if (options.firstFactor === "access") {
      const account = accessEmail
        ? await findAccountByEmail(sql, accessEmail)
        : null;
      return account
        ? { account }
        : { account: null, reason: "no account for this Access email" };
    }
    const taken = await takeChallenge(
      sql,
      form.get("challengeId") ?? "",
      "sign-in",
      now(),
      challengeFor,
    );
    if (!taken || taken.accountId !== challengeOf)
      return { account: null, reason: "challenge" };
    const passkey = await findPasskey(sql, form.get("credentialId") ?? "");
    if (!passkey) return { account: null, reason: "unknown passkey" };
    const account = await findAccountById(sql, passkey.accountId);
    try {
      const count = await verifySignIn(
        {
          clientDataJSON: form.get("clientDataJSON") ?? "",
          authenticatorData: form.get("authenticatorData") ?? "",
          signature: form.get("signature") ?? "",
        },
        passkey,
        {
          challenge: taken.challenge,
          origin: origin.origin,
          rpId,
          // A sign-in has the code as well. A check has only this, so a touch is not enough.
          person: challengeOf !== null,
        },
      );
      return { account, credential: { id: passkey.credentialId, count } };
    } catch (error) {
      return {
        account: null,
        reason:
          error instanceof PasskeyError
            ? `passkey: ${error.message}`
            : "passkey",
      };
    }
  }

  /**
   * A fresh proof of who the signed-in person is: their passkey, or behind Access their code. `of` says
   * what it is for: the challenge is kept under it, so a passkey's answer opens that and nothing else.
   */
  function proofOf(
    session: Session,
    form: URLSearchParams | null,
    lang: Lang,
    write: Context["audit"],
  ): Context["proof"] {
    const { account } = session;
    const mode = options.firstFactor;
    return {
      mode,
      async options(of) {
        if (mode !== "passkey") return respond("", 405);
        const challenge = randomChallenge();
        return json({
          challengeId: await newChallenge(
            sql,
            "sign-in",
            account.id,
            challenge,
            now(),
            of,
          ),
          publicKey: signInOptions({ rpId, challenge, person: true }),
        });
      },
      async check(of) {
        const given = form ?? new URLSearchParams();
        const key = `account:${account.id}`;
        if ((await failures(sql, key, now())) >= MAX_FAILURES) {
          await write("confirm", account.username, "refused", "locked");
          return {
            error: t(lang, "Too many attempts. Try again in 15 minutes."),
            status: 429,
          };
        }
        let reason: string | null = null;
        if (mode === "passkey") {
          const first = await firstFactor(given, null, account.id, of);
          if (first.credential)
            await setSignCount(
              sql,
              first.credential.id,
              first.credential.count,
            );
          if (!first.account) reason = first.reason ?? "passkey";
          else if (first.account.id !== account.id) reason = "another account";
        } else if (
          !(await takeCode(sql, account, given.get("code") ?? "", now()))
        )
          reason = "code";
        if (reason) {
          await recordFailure(sql, [key], now());
          await write("confirm", account.username, "refused", reason);
          return {
            error: t(
              lang,
              "That did not work. Check your passkey or code and try again.",
            ),
            status: 401,
          };
        }
        await clearFailures(sql, key);
        return null;
      },
    };
  }

  /** The signed-in person proves again who they are: their passkey, or behind Access their code. */
  async function confirm(context: Context): Promise<Response> {
    const { request, url, frame, session } = context;
    const { account } = session;
    const mode = options.firstFactor;
    const back = safeBack(url.searchParams.get("back"));
    const show = (error?: string, status = 200) =>
      respond(pages.confirmPage(frame, back, mode, error), status);
    if (url.pathname === "/confirm/options")
      return request.method === "POST"
        ? context.proof.options("")
        : respond("", 405);
    if (request.method === "GET") return show();
    const wrong = await context.proof.check("");
    if (wrong) return show(wrong.error, wrong.status);
    await confirmSession(sql, session.tokenHash, context.now);
    await context.audit("confirm", account.username, "ok", mode);
    return redirect(back);
  }

  async function handlePublic(
    request: Request,
    url: URL,
    lang: Lang,
    jar: Map<string, string>,
    ipKey: string,
    accessEmail: string | null,
  ): Promise<Response | null> {
    const frame: pages.Frame = {
      lang,
      path: url.pathname,
      account: null,
      csrf: null,
    };
    const mode = options.firstFactor;

    if (
      url.pathname === "/login/options" &&
      request.method === "POST" &&
      mode === "passkey"
    ) {
      const form = (await readForm(request)) ?? new URLSearchParams();
      if (
        crossSite(request) ||
        !same(form.get("csrf") ?? "", jar.get(PRE_COOKIE) ?? "")
      ) {
        return json({ error: "csrf" }, 403);
      }
      const challenge = randomChallenge();
      const challengeId = await newChallenge(
        sql,
        "sign-in",
        null,
        challenge,
        now(),
      );
      return json({
        challengeId,
        publicKey: signInOptions({ rpId, challenge }),
      });
    }

    if (url.pathname === "/login") {
      const pre = preCsrf(jar);
      const form =
        request.method === "POST"
          ? ((await readForm(request)) ?? new URLSearchParams())
          : url.searchParams;
      const back = requestBack(form.get("back"));
      const known =
        mode === "access" && accessEmail
          ? await findAccountByEmail(sql, accessEmail)
          : null;
      if (request.method === "GET") {
        if (await findSession(sql, jar.get(SESSION_COOKIE) ?? "", now()))
          return redirect(back ?? "/");
        if (mode === "access" && !known) {
          await audit(
            null,
            "sign-in",
            accessEmail,
            "refused",
            "no account for this Access email",
          );
          return respond(
            pages.messagePage(
              frame,
              t(lang, "Sign in"),
              t(
                lang,
                "This Cloudflare Access sign-in has no board account. Ask an admin.",
              ),
            ),
            403,
          );
        }
        const ended = url.searchParams.get("ended") === "1";
        return respond(
          pages.loginPage(frame, pre.value, mode, {
            error: ended
              ? t(lang, "Your session ended. Please sign in again.")
              : undefined,
            username: known?.username,
            back,
          }),
          200,
          {},
          pre.cookies,
        );
      }
      if (request.method !== "POST")
        return respond("", 405, { allow: "GET, POST" });
      const show = (message: string, status: number) =>
        respond(
          pages.loginPage(frame, pre.value, mode, {
            error: message,
            username: known?.username,
            back,
          }),
          status,
          {},
          pre.cookies,
        );
      if (
        crossSite(request) ||
        !same(form.get("csrf") ?? "", jar.get(PRE_COOKIE) ?? "")
      ) {
        await audit(null, "sign-in", null, "refused", "csrf");
        return show(t(lang, "The form expired. Please try again."), 403);
      }
      if ((await failures(sql, ipKey, now())) >= MAX_ADDRESS_FAILURES) {
        await audit(
          null,
          "sign-in",
          null,
          "refused",
          "too many attempts from one address",
        );
        return show(
          t(lang, "Too many attempts. Try again in 15 minutes."),
          429,
        );
      }
      const first = await firstFactor(form, accessEmail);
      const account = first.account;
      if (first.credential)
        await setSignCount(sql, first.credential.id, first.credential.count);
      const accountKey = account ? `account:${account.id}` : null;
      if (
        account &&
        accountKey &&
        (await failures(sql, accountKey, now())) >= MAX_FAILURES
      ) {
        await audit(account, "sign-in", account.username, "refused", "locked");
        return show(
          t(lang, "Too many attempts. Try again in 15 minutes."),
          429,
        );
      }
      const opened = account
        ? await finishSignIn(sql, account, form.get("code") ?? "", now())
        : null;
      if (!account || !opened) {
        await recordFailure(
          sql,
          accountKey ? [ipKey, accountKey] : [ipKey],
          now(),
        );
        await audit(
          account,
          "sign-in",
          account?.username ?? null,
          "refused",
          first.reason ?? (account ? "code" : "unknown"),
        );
        return show(
          t(
            lang,
            "That did not work. Check your passkey or code and try again.",
          ),
          401,
        );
      }
      if (accountKey) await clearFailures(sql, accountKey);
      await audit(account, "sign-in", account.username, "ok", mode);
      return redirect(back ?? "/", [
        cookie(SESSION_COOKIE, opened.token, MAX_SESSION_MS / 1000),
        cookie(PRE_COOKIE, "", 0),
      ]);
    }

    const setup = url.pathname.match(
      /^\/setup\/([A-Za-z0-9_-]{43})(\/options)?$/,
    );
    if (setup) {
      const token = setup[1] as string;
      const pre = preCsrf(jar);
      const link = await findSetupLink(sql, token, now());
      if (!link) {
        return respond(
          pages.messagePage(
            frame,
            t(lang, "Set up your account"),
            t(
              lang,
              "This setup link is not valid. Ask an admin for a new one.",
            ),
          ),
          404,
        );
      }
      if (setup[2]) {
        // The passkey registration's options, for webauthn.js.
        if (request.method !== "POST" || mode !== "passkey")
          return respond("", 405);
        const form = (await readForm(request)) ?? new URLSearchParams();
        if (
          crossSite(request) ||
          !same(form.get("csrf") ?? "", jar.get(PRE_COOKIE) ?? "")
        ) {
          return json({ error: "csrf" }, 403);
        }
        const challenge = randomChallenge();
        const challengeId = await newChallenge(
          sql,
          "register",
          link.account.id,
          challenge,
          now(),
        );
        return json({
          challengeId,
          publicKey: registrationOptions({
            rpId,
            rpName: "BlackArk Control Board",
            userId: `account-${link.account.id}`,
            userName: link.account.username,
            challenge,
            exclude: [],
          }),
        });
      }
      const show = (error?: string, status = 200) =>
        respond(
          pages.setupPage(
            frame,
            pre.value,
            {
              username: link.account.username,
              secret: link.totpSecret,
              uri: otpauthUri(
                "BlackArk Board",
                link.account.username,
                link.totpSecret,
              ),
              mode,
              token,
              email: link.account.access_email,
            },
            error,
          ),
          status,
          {},
          pre.cookies,
        );
      if (request.method === "GET") return show();
      if (request.method !== "POST")
        return respond("", 405, { allow: "GET, POST" });
      const form = (await readForm(request)) ?? new URLSearchParams();
      if (
        crossSite(request) ||
        !same(form.get("csrf") ?? "", jar.get(PRE_COOKIE) ?? "")
      ) {
        await audit(
          link.account,
          "account.setup",
          link.account.username,
          "refused",
          "csrf",
        );
        return show(t(lang, "The form expired. Please try again."), 403);
      }
      if ((await failures(sql, ipKey, now())) >= MAX_ADDRESS_FAILURES) {
        return show(
          t(lang, "Too many attempts. Try again in 15 minutes."),
          429,
        );
      }
      let passkey = null;
      if (mode === "passkey") {
        const taken = await takeChallenge(
          sql,
          form.get("challengeId") ?? "",
          "register",
          now(),
        );
        try {
          if (!taken || taken.accountId !== link.account.id)
            throw new PasskeyError("challenge");
          passkey = await verifyRegistration(
            {
              clientDataJSON: form.get("clientDataJSON") ?? "",
              attestationObject: form.get("attestationObject") ?? "",
            },
            { challenge: taken.challenge, origin: origin.origin, rpId },
          );
        } catch (error) {
          await recordFailure(sql, [ipKey], now());
          await audit(
            link.account,
            "account.setup",
            link.account.username,
            "refused",
            `passkey: ${(error as Error).message}`,
          );
          return show(t(lang, "The passkey was not made. Try again."), 400);
        }
      }
      const result = await completeSetup(
        sql,
        token,
        form.get("code") ?? "",
        now(),
        passkey,
        mode === "passkey",
      );
      if (!result.ok) {
        await recordFailure(sql, [ipKey], now());
        await audit(
          link.account,
          "account.setup",
          link.account.username,
          "refused",
          result.reason,
        );
        return show(
          t(
            lang,
            result.reason === "code"
              ? "That code is not right. Check your app's time and try the next code."
              : result.reason === "passkey"
                ? "The passkey was not made. Try again."
                : "This setup link is not valid. Ask an admin for a new one.",
          ),
          400,
        );
      }
      await audit(
        result.account,
        "account.setup",
        result.account.username,
        "ok",
        mode,
      );
      return respond(
        pages.messagePage(
          frame,
          t(lang, "Set up your account"),
          t(lang, "Setup is done. You can sign in now."),
        ),
        200,
        {},
        [cookie(PRE_COOKIE, "", 0)],
      );
    }
    return null;
  }

  async function handleSignedIn(context: Context): Promise<Response> {
    const { url, session, frame, lang } = context;
    const role = session.account.role;
    const method = context.request.method;
    const path = url.pathname;
    const needs = (permission: Permission) => can(role, permission);
    const checkins = () => context.snapshot<CheckinExport>("checkins");
    const banner = (snap: Snapshot<CheckinExport>) => {
      const updatedAt = checkinDataUpdatedAt(snap.value, snap.fetchedAt);
      return html`${pages.staleBanner(lang, snap.fetchedAt, snap.error)}${pages.ageWarning(lang, updatedAt, checkinDataStale(updatedAt, context.now))}${pages.unfinishedWarning(lang, snap.value?.unfinished)}${pages.mailWarning(lang, snap.value?.mailFailures)}`;
    };

    if (path === "/logout" && method === "POST") {
      await endSession(sql, session.tokenHash);
      await context.audit("sign-out", session.account.username);
      return redirect("/login", [cookie(SESSION_COOKIE, "", 0)]);
    }

    if (method === "GET" && path === "/") {
      const [data, billing, open] = await Promise.all([
        checkins(),
        context.snapshot<BillingSnapshot | null>("billing"),
        frame.cases && needs("cases.read") ? openWork(sql, context.now) : null,
      ]);
      await context.audit("view", "overview");
      return respond(
        pages.overviewPage(
          frame,
          data.value ? overview(data.value, context.now) : null,
          await services(),
          banner(data),
          billing.value?.failed.length ?? null,
          open,
        ),
      );
    }

    if (method === "GET" && path === "/customers") {
      const data = await checkins();
      const filter = url.searchParams.get("plan");
      const known = (pages.CUSTOMER_FILTERS as readonly string[]).includes(
        filter ?? "",
      )
        ? filter
        : null;
      await context.audit("view", "customers", "ok", known ?? undefined);
      const rows = data.value ? customerRows(data.value, context.now) : [];
      return respond(
        pages.customersPage(
          frame,
          pages.filterCustomers(rows, known),
          known,
          banner(data),
        ),
      );
    }

    const customer = path.match(/^\/customers\/([^/]+)$/);
    if (method === "GET" && customer) {
      let id = "";
      try {
        id = decodeURIComponent(customer[1] as string);
      } catch {}
      if (!CUSTOMER_ID.test(id)) return notFound(frame);
      const data = await checkins();
      await context.audit("view", `customer:${id}`);
      const rows = data.value ? customerRows(data.value, context.now) : [];
      const extra = (
        await Promise.all(
          extensions.map((one) => one.timeline?.(id) ?? Promise.resolve([])),
        )
      ).flat();
      const events = data.value ? timeline(data.value, id, extra) : extra;
      const sections = (
        await Promise.all(
          extensions.map(
            (one) => one.customerSection?.(id, lang) ?? Promise.resolve(null),
          ),
        )
      ).filter((one): one is Html => one !== null);
      // The customer's lines on the phone relay, with their carrier (#109).
      const lines = await context.snapshot<RelayLine[] | null>("relay-lines");
      const theirs = lines.value?.filter((line) => line.billed === id) ?? [];
      // What the licence signer signed for them, and which key their installs' licences are on.
      const signings = await context.snapshot<SignerRecord | null>("signings");
      if (
        signings.value?.licences.some((row) => row.customer === id) ||
        data.value?.installs.some(
          (one) => one.customerId === id && one.licenceKey,
        )
      )
        sections.push(
          pages.signerSection(
            lang,
            signings,
            data.value?.installs ?? [],
            now(),
            { known: new Set([id]), customer: id },
          ),
        );
      if (theirs.length > 0)
        sections.unshift(
          pages.relayLinesSection(
            lang,
            { ...lines, value: theirs },
            { known: new Set([id]), billedTo: false },
          ),
        );
      return respond(
        pages.customerPage(
          frame,
          id,
          rows.find((row) => row.customerId === id) ?? null,
          events,
          banner(data),
          extensions.length > 0 && needs("cases.write"),
          sections,
        ),
      );
    }

    if (method === "GET" && path === "/billing") {
      await context.audit("view", "billing");
      const result = await context.snapshot<BillingSnapshot | null>("billing");
      return respond(pages.billingPage(frame, result.value, result.error));
    }

    if (method === "GET" && path === "/services") {
      await context.audit("view", "services");
      const [checkins, signings] = await Promise.all([
        context.snapshot<CheckinExport>("checkins"),
        context.snapshot<SignerRecord | null>("signings"),
      ]);
      const known = new Set(
        checkins.value
          ? customerRows(checkins.value, now()).map((row) => row.customerId)
          : [],
      );
      return respond(
        pages.servicesPage(frame, await services(), [
          pages.signerSection(
            frame.lang,
            signings,
            checkins.value?.installs ?? [],
            now(),
            { known, customer: null },
          ),
          pages.mailWarning(frame.lang, checkins.value?.mailFailures),
          pages.passwordMailsSection(frame.lang, checkins, known),
        ]),
      );
    }

    if (method === "GET" && path === "/issues") {
      await context.audit("view", "issues");
      const result = await context.snapshot<WorkItem[] | null>("issues");
      return respond(pages.issuesPage(frame, result.value, result.error));
    }

    if (method === "GET" && path === "/audit") {
      if (!needs("audit.read")) return context.refuse();
      const perPage = 100;
      const total = await countAudit(sql);
      const pagesCount = Math.max(1, Math.ceil(total / perPage));
      const page = Math.min(
        pagesCount,
        Math.max(
          1,
          Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1,
        ),
      );
      await context.audit(
        "view",
        "audit",
        "ok",
        page > 1 ? `page ${page}` : undefined,
      );
      const chain = await context.snapshot<{ brokenAt: number | null }>(
        "audit-chain",
      );
      return respond(
        pages.auditPage(
          frame,
          await readAudit(sql, perPage, (page - 1) * perPage),
          page,
          pagesCount,
          chain.value && chain.checkedAt !== null
            ? { brokenAt: chain.value.brokenAt, checkedAt: chain.checkedAt }
            : null,
        ),
      );
    }

    if (path === "/accounts") {
      if (!needs("accounts.manage")) return context.refuse();
      const manageable = ROLES.filter((target) => canManage(role, target));
      const withEmail = options.firstFactor === "access";
      const show = async (
        message?: { setupLink?: string; username?: string; error?: string },
        status = 200,
      ) =>
        respond(
          pages.accountsPage(
            frame,
            await listAccounts(sql),
            [...manageable],
            (account) =>
              canManage(role, account.role) &&
              account.id !== session.account.id,
            message,
            withEmail,
          ),
          status,
        );
      if (method === "GET") {
        await context.audit("view", "accounts");
        return show();
      }
      if (method !== "POST") return respond("", 405, { allow: "GET, POST" });
      const form = context.form ?? new URLSearchParams();
      const action = form.get("action") ?? "";
      const username = (form.get("username") ?? "").trim().toLowerCase();
      const link = (token: string) => `${origin.origin}/setup/${token}`;
      if (action === "create") {
        const wanted = form.get("role") ?? "";
        if (!validRole(wanted) || !canManage(role, wanted)) {
          await context.audit(
            "account.create",
            username,
            "refused",
            `role ${wanted}`,
          );
          return context.refuse();
        }
        const email = withEmail
          ? (form.get("email") ?? "").trim().toLowerCase()
          : null;
        try {
          const token = await createPendingAccount(
            sql,
            { username, role: wanted, accessEmail: email },
            session.account.username,
            context.now,
          );
          await context.audit(
            "account.create",
            username,
            "ok",
            `role ${wanted}`,
          );
          return show({ setupLink: link(token), username });
        } catch (error) {
          const reason = error instanceof Error ? error.message : "";
          await context.audit("account.create", username, "refused", reason);
          const messages: Record<string, string> = {
            taken: "That user name is taken.",
            "email-taken": "That email already has an account.",
            "bad-email": "That email address is not valid.",
          };
          return show(
            {
              error: t(
                lang,
                messages[reason] ?? "That user name is not valid.",
              ),
            },
            400,
          );
        }
      }
      if (action === "reset" || action === "disable") {
        const target = await findAccount(sql, username);
        if (!target) return show({ error: t(lang, "No such account.") }, 404);
        if (!canManage(role, target.role) || target.id === session.account.id) {
          await context.audit(
            `account.${action}`,
            username,
            "refused",
            `role ${target.role}`,
          );
          return context.refuse();
        }
        if (
          target.role === "owner" &&
          target.status === "active" &&
          (await activeOwners(sql)) <= 1
        ) {
          await context.audit(
            `account.${action}`,
            username,
            "refused",
            "last owner",
          );
          return show(
            {
              error: t(
                lang,
                "The last active owner cannot be disabled or reset.",
              ),
            },
            400,
          );
        }
        if (action === "disable") {
          await disableAccount(sql, target, context.now);
          await context.audit("account.disable", username);
          return show();
        }
        const token = await resetAccount(sql, target, context.now);
        await context.audit("account.reset", username);
        return show({ setupLink: link(token), username });
      }
      return respond("", 400);
    }

    for (const extension of extensions) {
      const answer = await extension.handle(context);
      if (answer) return answer;
    }
    return notFound(frame);
  }

  function notFound(frame: pages.Frame): Response {
    return respond(
      pages.messagePage(
        frame,
        t(frame.lang, "Not found"),
        t(frame.lang, "There is no such page."),
      ),
      404,
    );
  }

  return {
    /** `ip` is the caller's address (Cloudflare's Cf-Connecting-Ip); only its hash is kept, 15 minutes, for sign-in limits. */
    async fetch(request: Request, ip = "unknown"): Promise<Response> {
      const url = new URL(request.url);
      const jar = readCookies(request);
      const lang: Lang = jar.get(LANG_COOKIE) === "el" ? "el" : "en";

      let accessEmail: string | null = null;
      if (options.access && !ACCESS_EXEMPT.has(url.pathname)) {
        const passed = await options.access(request);
        if (!passed.ok) {
          log(
            `control-board: refused without Cloudflare Access (${passed.reason})`,
          );
          return new Response("Not through Cloudflare Access.", {
            status: 403,
            headers: {
              "content-type": "text/plain",
              "cache-control": "no-store",
              ...SECURITY_HEADERS,
            },
          });
        }
        accessEmail = passed.email;
      }

      if (url.pathname === "/board.css") {
        return new Response(CSS, {
          headers: {
            "content-type": "text/css; charset=utf-8",
            "cache-control": "max-age=3600",
            ...SECURITY_HEADERS,
          },
        });
      }
      const asset = Object.hasOwn(BRAND_ASSETS, url.pathname)
        ? BRAND_ASSETS[url.pathname]
        : undefined;
      if (asset && (request.method === "GET" || request.method === "HEAD")) {
        // The company's favicons and the fonts, from brand/, served by the board itself.
        return new Response(Buffer.from(asset.base64, "base64"), {
          headers: {
            "content-type": asset.type,
            "cache-control": "max-age=86400",
            ...SECURITY_HEADERS,
          },
        });
      }
      if (url.pathname === "/webauthn.js" || url.pathname === "/refresh.js") {
        const script =
          url.pathname === "/refresh.js"
            ? pages.REFRESH_SCRIPT
            : BROWSER_SCRIPT;
        return new Response(script, {
          headers: {
            "content-type": "text/javascript; charset=utf-8",
            "cache-control": "max-age=3600",
            ...SECURITY_HEADERS,
          },
        });
      }
      if (url.pathname === "/healthz") {
        return new Response("ok", {
          headers: {
            "content-type": "text/plain",
            "cache-control": "no-store",
          },
        });
      }
      if (url.pathname === "/lang" && request.method === "GET") {
        const to = url.searchParams.get("to") === "el" ? "el" : "en";
        return redirect(safeBack(url.searchParams.get("back")), [
          `${LANG_COOKIE}=${to}; Path=/; Max-Age=31536000; Secure; HttpOnly; SameSite=Strict`,
        ]);
      }

      const ipKey = await addressKey(sql, ip, now());
      const open = await handlePublic(
        request,
        url,
        lang,
        jar,
        ipKey,
        accessEmail,
      );
      if (open) return open;
      for (const extension of extensions) {
        const answer = await extension.handlePublic?.(request, url);
        if (answer) return answer;
      }

      // A page bringing itself up to date is not somebody at the desk.
      const refreshing =
        request.method === "GET" &&
        REFRESHING.test(url.pathname) &&
        request.headers.get(REFRESH_HEADER) === "1";
      const session = await findSession(
        sql,
        jar.get(SESSION_COOKIE) ?? "",
        now(),
        !refreshing && !url.pathname.endsWith("/part"),
      );
      // Behind Access, the session must belong to the person Access let through.
      if (
        !session ||
        (options.firstFactor === "access" &&
          session.account.access_email !== accessEmail)
      ) {
        const hadOne = jar.has(SESSION_COOKIE);
        const wanted =
          request.method === "GET" && url.pathname === "/request"
            ? requestBack(url.pathname + url.search)
            : null;
        // On a click from another website the browser keeps the board's cookie back (SameSite=Strict), so
        // a person who is signed in looks as if they were not. One more click, on this page, brings it.
        if (
          wanted &&
          ["cross-site", "same-site"].includes(
            request.headers.get("sec-fetch-site") ?? "",
          )
        )
          return respond(
            pages.openRequestPage(
              { lang, path: url.pathname, account: null, csrf: null },
              wanted,
            ),
          );
        const query = new URLSearchParams({
          ...(hadOne ? { ended: "1" } : {}),
          ...(wanted ? { back: wanted } : {}),
        }).toString();
        return redirect(
          query ? `/login?${query}` : "/login",
          hadOne ? [cookie(SESSION_COOKIE, "", 0)] : [],
        );
      }
      const frame: pages.Frame = {
        lang,
        // The other language is of the same request.
        path: requestBack(url.pathname + url.search) ?? url.pathname,
        account: session.account,
        csrf: session.csrf,
        cases: (options.extensions ?? []).length > 0,
        refreshes: REFRESHING.test(url.pathname),
      };
      const form = await readForm(request);
      /** Which part of a page was looked at (a filter, a page number), so that another part is another look. */
      const asked = [...url.searchParams]
        .map(([key, value]) => `${key}=${value}`)
        .join(" ")
        .slice(0, 200);
      const seen = (detail?: string) => detail ?? (asked || undefined);
      const write: Context["audit"] = async (
        action,
        target,
        outcome = "ok",
        detail,
      ) => {
        // The same page still open is one look, written once in half an hour, not once a minute.
        if (
          refreshing &&
          action === "view" &&
          (await viewedSince(
            sql,
            session.account.username,
            target,
            seen(detail),
            now() - 30 * 60_000,
          ))
        )
          return;
        await audit(
          session.account,
          action,
          target,
          outcome,
          action === "view" ? seen(detail) : detail,
        );
      };
      const context: Context = {
        request,
        url,
        lang,
        session,
        frame,
        now: now(),
        form,
        audit: write,
        proof: proofOf(session, form, lang, write),
        refuse: async () => {
          await audit(
            session.account,
            "refused",
            `${request.method} ${url.pathname}`,
            "refused",
            "role",
          );
          return respond(
            pages.messagePage(
              frame,
              t(lang, "Not allowed"),
              t(lang, "Your role does not allow this."),
            ),
            403,
          );
        },
        snapshot: (source) => readSnapshot(sql, source),
      };
      if (request.method === "POST") {
        if (
          crossSite(request) ||
          !same(form?.get("csrf") ?? "", session.csrf)
        ) {
          await audit(
            session.account,
            "refused",
            `POST ${url.pathname}`,
            "refused",
            "csrf",
          );
          return respond(
            pages.messagePage(
              frame,
              t(lang, "Not allowed"),
              t(lang, "The form expired. Please try again."),
            ),
            403,
          );
        }
      } else if (request.method !== "GET" && request.method !== "HEAD") {
        return respond("", 405);
      }
      try {
        if (url.pathname === "/confirm" || url.pathname === "/confirm/options")
          return await confirm(context);
        if (
          sensitive(request.method, url.pathname) &&
          now() - session.confirmedAt > CONFIRMED_MS
        ) {
          await context.audit(
            "refused",
            `${request.method} ${url.pathname}`,
            "refused",
            "confirm first",
          );
          // Back to the page the button is on. Nothing was done, and nothing is done by itself after.
          const back = url.pathname.replace(/\/(act|package)$/, (_, last) =>
            last === "act" ? "/manage" : "",
          );
          return redirect(`/confirm?back=${encodeURIComponent(back)}`);
        }
        return await handleSignedIn(context);
      } catch (error) {
        log(
          `control-board: ${request.method} ${url.pathname} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        return respond(
          pages.messagePage(
            frame,
            t(lang, "Error"),
            t(lang, "Something went wrong. It is in the server log."),
          ),
          500,
        );
      }
    },
  };
}
