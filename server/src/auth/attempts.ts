/**
 * How many wrong passwords in a row (security review of v0.1.54, 25 Nov 2026).
 *
 * Password sign-in had no limit on desktop installs: Better Auth limits attempts only in production,
 * and a desktop server never runs as production. With the office network on, anybody on that
 * network could guess the administrator's password without end. Now five wrong passwords for one
 * account within fifteen minutes lock it for fifteen minutes, and every wrong one is written down.
 *
 * Kept in memory: a desktop ArkAgent is one server process, and password sign-in is only offered
 * there. A restart forgets it, which at worst gives a guesser five more tries after a restart they
 * cannot cause.
 */
import type { Context, MiddlewareHandler } from "hono";

export const MAX_FAILURES = 5;
export const WINDOW_MS = 15 * 60_000;
export const LOCK_MS = 15 * 60_000;

export type AttemptLimiter = ReturnType<typeof createAttemptLimiter>;

/** How many accounts' counts are kept at most. */
const MAX_KEYS = 10_000;

export function createAttemptLimiter(
  options: {
    maxFailures?: number;
    windowMs?: number;
    lockMs?: number;
    now?: () => number;
  } = {},
) {
  const maxFailures = options.maxFailures ?? MAX_FAILURES;
  const windowMs = options.windowMs ?? WINDOW_MS;
  const lockMs = options.lockMs ?? LOCK_MS;
  const now = options.now ?? Date.now;
  const failures = new Map<string, number[]>();
  const lockedUntil = new Map<string, number>();
  const inFlight = new Set<string>();

  /**
   * Old entries go, so a flood of made-up keys cannot fill the memory. If a flood within the window
   * still leaves too many, the oldest counts go first (never a lock): at worst one account's count
   * of wrong passwords starts again, and a password check is slow enough that this takes a lot.
   */
  function prune(at: number) {
    if (failures.size + lockedUntil.size < MAX_KEYS) return;
    for (const [key, times] of failures)
      if (times.every((when) => at - when >= windowMs)) failures.delete(key);
    for (const [key, until] of lockedUntil)
      if (until <= at) lockedUntil.delete(key);
    for (const key of failures.keys()) {
      if (failures.size + lockedUntil.size < MAX_KEYS / 2) break;
      failures.delete(key);
    }
  }

  return {
    /**
     * One attempt at a time per key (security review of v0.1.55): an attempt starts only when no
     * other for the same account is still being checked, so a burst sent at once is answered one
     * by one, each counted before the next. False when one is already running.
     */
    begin(key: string): boolean {
      if (inFlight.has(key)) return false;
      inFlight.add(key);
      return true;
    },

    end(key: string) {
      inFlight.delete(key);
    },

    /** How long this key stays locked, in milliseconds; 0 when it is not. */
    lockedFor(key: string): number {
      const until = lockedUntil.get(key) ?? 0;
      const left = until - now();
      if (left > 0) return left;
      lockedUntil.delete(key);
      return 0;
    },

    /** A wrong one. True when this one locked the key. */
    fail(key: string): boolean {
      const at = now();
      prune(at);
      const recent = (failures.get(key) ?? []).filter(
        (when) => at - when < windowMs,
      );
      recent.push(at);
      if (recent.length >= maxFailures) {
        failures.delete(key);
        lockedUntil.set(key, at + lockMs);
        return true;
      }
      failures.set(key, recent);
      return false;
    },

    /** A right one: the count starts again. */
    succeed(key: string) {
      failures.delete(key);
    },

    /** Nothing counted and nothing locked: the person proved who they are another way. */
    clear(key: string) {
      failures.delete(key);
      lockedUntil.delete(key);
    },
  };
}

/**
 * The route guard: refused while the key is locked, or while another attempt for it is still being
 * checked; after the route answers, a wrong password (400, 401 or 403) counts, and a right one starts
 * the count again. An attempt that throws counts as wrong. A key of null is not counted at all (a
 * password change from somebody with no session, which the route refuses anyway).
 */
export function attemptGuard(options: {
  limiter: AttemptLimiter;
  keyOf: (context: Context) => Promise<string | null>;
  onFailure?: (context: Context, locked: boolean) => Promise<void>;
}): MiddlewareHandler {
  const tooMany = (context: Context, minutes: number) =>
    context.json(
      {
        error: `Too many wrong passwords. Try again in ${minutes} minutes.`,
        code: "too_many_attempts",
      },
      429,
    );
  return async (context, next) => {
    if (context.req.method !== "POST") return next();
    const key = await options.keyOf(context);
    if (key === null) return next();
    const left = options.limiter.lockedFor(key);
    if (left > 0) return tooMany(context, Math.ceil(left / 60_000));
    if (!options.limiter.begin(key))
      return context.json(
        {
          error:
            "Another sign-in for this account is still being checked. Wait a moment, then try again.",
          code: "attempt_in_progress",
        },
        429,
      );
    let status = 0;
    try {
      await next();
      // Hono turns a throw into a 500 and keeps the error: still a throw, so still counted.
      status = context.error ? 0 : context.res.status;
    } finally {
      options.limiter.end(key);
      // A throw counts as wrong (it may be a way round the check). A server error answered as one
      // (the database is down) is not a wrong password, and is not written down as one.
      if (status === 0 || status === 400 || status === 401 || status === 403) {
        const locked = options.limiter.fail(key);
        await options.onFailure?.(context, locked).catch(() => undefined);
      } else if (status < 300) options.limiter.succeed(key);
    }
  };
}

/**
 * The JSON body of a request whose content type is exactly `application/json` (a `charset=utf-8`
 * parameter allowed), as an object, or null. Anything else is refused by the callers: a type such as
 * `application/x-www-form-urlencoded, application/json` reads as JSON to a check that looks at the
 * end and as a form to the sign-in library (the Security Engineer's review of v0.1.57, F-A).
 */
async function strictJsonObject(
  context: Context,
): Promise<Record<string, unknown> | null> {
  const [media = "", ...parameters] = (
    context.req.header("content-type") ?? ""
  ).split(";");
  if (media.trim().toLowerCase() !== "application/json") return null;
  if (
    !parameters.every((parameter) =>
      /^\s*charset\s*=\s*"?utf-8"?\s*$/i.test(parameter),
    )
  )
    return null;
  const body = (await context.req.raw
    .clone()
    .json()
    .catch(() => null)) as unknown;
  return body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

/**
 * The request passed on, rebuilt from the body this side read, with a plain JSON content type: what
 * was counted or checked here is exactly what the sign-in library reads.
 */
function asCleanJson(context: Context, body: Record<string, unknown>) {
  const headers = new Headers(context.req.raw.headers);
  headers.set("content-type", "application/json");
  headers.delete("content-length");
  headers.delete("content-encoding");
  headers.delete("transfer-encoding");
  context.req.raw = new Request(context.req.raw.url, {
    method: context.req.raw.method,
    headers,
    body: JSON.stringify(body),
  });
}

/**
 * Email sign-in takes only the app's own JSON request (security review of v0.1.56, finding 1; and of
 * v0.1.57, F-A): the wrong-password lock counts by the email in that JSON, so a form, or a type that
 * a form could hide behind, would let guesses go uncounted. The request is passed on rebuilt, so the
 * library checks the very email that was counted.
 */
export function jsonSignInOnly(): MiddlewareHandler {
  return async (context, next) => {
    if (context.req.method !== "POST") return next();
    const body = await strictJsonObject(context);
    if (!body)
      return context.json(
        { error: "Sign in from the ArkAgent app.", code: "json_only" },
        415,
      );
    if (typeof body.email !== "string" || body.email.trim() === "")
      return context.json(
        { error: "Write your email and password.", code: "email_required" },
        400,
      );
    asCleanJson(context, body);
    return next();
  };
}

/**
 * A password change through Better Auth's own route signs out every other session, whatever the
 * request asked (v0.1.57; the security review of v0.1.56). The team's own route already does
 * (accounts/team.ts `changePassword`); this one let `revokeOtherSessions` be left out, so a session
 * somebody else held went on working after the password that let them in was changed. Only JSON is
 * read, as the app sends it: anything else is refused before a password is checked.
 */
export function revokeOtherSessionsOnPasswordChange(): MiddlewareHandler {
  return async (context, next) => {
    if (context.req.method !== "POST") return next();
    const body = await strictJsonObject(context);
    if (!body)
      return context.json(
        {
          error: "Change your password from the ArkAgent app.",
          code: "json_only",
        },
        415,
      );
    asCleanJson(context, { ...body, revokeOtherSessions: true });
    return next();
  };
}
