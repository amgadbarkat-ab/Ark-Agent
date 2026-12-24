/**
 * A customer's team over HTTP (accounts/team.ts), at `/api/team`:
 * - GET  /setup               whether this ArkAgent still needs its administrator (no sign-in)
 * - POST /setup               {name, email, password}: makes the administrator, once (no sign-in)
 * - GET  /me                  the signed-in person's role, status, and whether to change the password
 * - POST /me/password         {current, next}: the first sign-in's new password
 * - GET  /                    the team (administrator)
 * - POST /members             {name, email, password, agentIds, move?}: a sub-profile (administrator)
 * - PUT  /members/:id/agents  {agentIds, move?}: which employees it has (administrator)
 * - PUT  /members/:id/password {password}: a new first password for them (administrator)
 * - DELETE /members/:id       takes it off the team (administrator)
 * - POST /billing/sync        BlackArk's paid number applied now (administrator)
 * A 409 from a member change with `conflicts` lists the employees another person has, and who: the
 * app asks the administrator to confirm, then sends `move: true`.
 */
import { timingSafeEqual } from "node:crypto";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import type { AppVariables } from "../auth/guards";
import { TeamError, type TeamService } from "./team";

type Middleware = MiddlewareHandler<{ Variables: AppVariables }>;

const person = {
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(10).max(128),
};
const memberBody = z.strictObject({
  ...person,
  agentIds: z.array(z.string().min(1).max(200)).min(1).max(200),
  move: z.boolean().optional(),
});
const agentsBody = z.strictObject({
  agentIds: z.array(z.string().min(1).max(200)).min(1).max(200),
  move: z.boolean().optional(),
});

function failed(error: unknown) {
  if (error instanceof TeamError)
    return {
      status: error.status,
      body: {
        error: error.message,
        ...(error.detail ? { detail: error.detail } : {}),
      },
    };
  throw error;
}

/** The header the install's own window sends its set-up secret in. */
export const SETUP_TOKEN_HEADER = "x-ark-setup-token";

function sameSecret(offered: string, expected: string): boolean {
  const a = Buffer.from(offered);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Whether a request carries the set-up secret, as only this install's own window does. */
export function fromOwnWindow(
  context: Context,
  setupToken: string | undefined,
): boolean {
  const expected = setupToken?.trim();
  return (
    !!expected &&
    sameSecret(context.req.header(SETUP_TOKEN_HEADER) ?? "", expected)
  );
}

/**
 * Mounted before sign-in: only whether set-up is needed, and the set-up itself, once.
 *
 * With `setupToken` (the desktop, security review of v0.1.54): only the install's own window can make
 * the administrator. The desktop gives that window the secret, and nothing else on the computer or
 * on a web page knows it, so an upgraded install waiting for its administrator cannot be claimed
 * first by somebody else.
 */
/** The session a request came with (Better Auth's cookie: `<token>.<signature>`), or undefined. */
export function sessionToken(cookie: string): string | undefined {
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (
      name !== "better-auth.session_token" &&
      name !== "__Secure-better-auth.session_token"
    )
      continue;
    const value = decodeURIComponent(rest.join("="));
    return value.split(".")[0] || undefined;
  }
  return undefined;
}

export function teamSetupRoutes(
  service: TeamService,
  options: {
    setupToken?: string;
    /**
     * Refuse set-up when there is no secret at all (security review of v0.1.55, R6): with password
     * sign-in, set-up open to whoever comes first is the takeover F1 closed. The desktop always
     * makes the secret; any other deployment sets ARK_SETUP_TOKEN and opens `/#ark-setup=<it>`.
     */
    tokenRequired?: boolean;
  } = {},
) {
  const app = new Hono();
  app.get("/setup", async (context) =>
    context.json({ needed: await service.setupNeeded() }),
  );
  app.post("/setup", async (context) => {
    const expected = options.setupToken?.trim();
    if (!expected && options.tokenRequired)
      return context.json(
        {
          error:
            "Set-up is closed: this ArkAgent has no set-up secret. Set ARK_SETUP_TOKEN, then open ArkAgent with it.",
          code: "setup_secret_missing",
        },
        403,
      );
    if (expected && !fromOwnWindow(context, expected))
      return context.json(
        {
          error:
            "Make the administrator's account in the ArkAgent window on this computer.",
          code: "setup_window_only",
        },
        403,
      );
    const parsed = z
      .strictObject(person)
      .safeParse(await context.req.json().catch(() => null));
    if (!parsed.success)
      return context.json(
        {
          error:
            "Write a name, an email and a password of 10 or more characters.",
        },
        400,
      );
    try {
      return context.json(await service.setup(parsed.data), 201);
    } catch (error) {
      const { status, body } = failed(error);
      return context.json(body, status);
    }
  });
  return app;
}

export function teamRoutes(
  requireUser: Middleware,
  service: TeamService,
  options: {
    /** An administrator just set somebody's first password. */
    onFirstPassword?: (person: { userId: string; email: string }) => void;
  } = {},
) {
  const app = new Hono<{ Variables: AppVariables }>();
  app.use("*", requireUser);

  const run = async (
    // biome-ignore lint/suspicious/noExplicitAny: every route's own path type
    context: Context<{ Variables: AppVariables }, any>,
    work: () => Promise<unknown>,
    ok = 200 as 200 | 201,
  ) => {
    try {
      return context.json((await work()) ?? {}, ok);
    } catch (error) {
      const { status, body } = failed(error);
      return context.json(body, status);
    }
  };

  app.get("/me", (context) =>
    run(context, () => service.me(context.var.actor.id)),
  );
  app.post("/me/password", async (context) => {
    const parsed = z
      .strictObject({
        current: z.string().max(128),
        next: z.string().min(10).max(128),
      })
      .safeParse(await context.req.json().catch(() => null));
    if (!parsed.success)
      return context.json(
        { error: "The new password must be 10 to 128 characters." },
        400,
      );
    return run(context, () =>
      service.changePassword(
        context.var.actor.id,
        parsed.data.current,
        parsed.data.next,
        sessionToken(context.req.header("cookie") ?? ""),
      ),
    );
  });
  app.get("/", (context) =>
    run(context, async () => ({
      members: await service.list(context.var.actor.id),
    })),
  );
  app.post("/members", async (context) => {
    const parsed = memberBody.safeParse(
      await context.req.json().catch(() => null),
    );
    if (!parsed.success)
      return context.json(
        {
          error:
            "Write a name, an email, a password of 10 or more characters, and choose at least one digital employee.",
        },
        400,
      );
    return run(
      context,
      () => service.addSubprofile(context.var.actor.id, parsed.data),
      201,
    );
  });
  app.put("/members/:id/agents", async (context) => {
    const parsed = agentsBody.safeParse(
      await context.req.json().catch(() => null),
    );
    if (!parsed.success)
      return context.json(
        { error: "Choose at least one digital employee." },
        400,
      );
    return run(context, () =>
      service.setAgents(
        context.var.actor.id,
        context.req.param("id"),
        parsed.data.agentIds,
        parsed.data.move === true,
      ),
    );
  });
  app.put("/members/:id/password", (context) =>
    run(context, async () => {
      const parsed = z
        .strictObject({ password: z.string().max(1_000) })
        .safeParse(await context.req.json().catch(() => null));
      options.onFirstPassword?.(
        await service.setFirstPassword(
          context.var.actor.id,
          context.req.param("id"),
          // Nothing readable is a password too short, once it is known who asks.
          parsed.success ? parsed.data.password : "",
        ),
      );
    }),
  );
  app.delete("/members/:id", (context) =>
    run(context, () =>
      service.remove(context.var.actor.id, context.req.param("id")),
    ),
  );
  app.post("/billing/sync", (context) =>
    run(context, async () => {
      // The administrator only, checked before BlackArk is asked (security review, 25 Nov).
      await service.list(context.var.actor.id);
      await service.syncBilling();
      return { members: await service.list(context.var.actor.id) };
    }),
  );
  return app;
}
