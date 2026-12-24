import { eq } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import type { Database } from "../db/client";
import { userRoles } from "../db/schema";
import type { OpenBotRole } from "./roles";

export type AuthenticatedActor = {
  id: string;
  email: string;
  name?: string | null;
  image?: string | null;
  role: OpenBotRole;
};

export type AuthService = {
  handler: (request: Request) => Response | Promise<Response>;
  api: {
    getSession: (input: {
      headers: Headers;
      query?: { disableCookieCache: boolean };
    }) => Promise<{
      user: {
        id: string;
        email: string;
        name?: string | null;
        image?: string | null;
        /** Set only by a server-verified organization authority. */
        role?: OpenBotRole;
      };
      /** Absent where the sign-in is kept somewhere else (auth/organization.ts). */
      session?: { id: string };
    } | null>;
  };
};

export type RoleRepository = {
  rolesForUser: (userId: string) => Promise<OpenBotRole[]>;
};

export type AppVariables = {
  actor: AuthenticatedActor;
  /** The signed-in session, for what must not outlive it. Never sent anywhere. */
  sessionId?: string;
  /** Random per request; sent back as `x-request-id` and written to the log lines about it. */
  requestId?: string;
};

export function createRoleRepository(database: Database): RoleRepository {
  return {
    rolesForUser: async (userId) => {
      const records = await database
        .select({ role: userRoles.role })
        .from(userRoles)
        .where(eq(userRoles.userId, userId));

      return records.map((record) => record.role);
    },
  };
}

/** What a person on their first password may still reach: who they are, and the steps to start. */
export const FIRST_SIGN_IN_PATHS: ReadonlySet<string> = new Set([
  "/api/me",
  "/api/me/terms",
  "/api/me/onboarding",
  "/api/team/me",
  "/api/team/me/password",
  "/api/activation",
]);

export function createRequireUser(
  auth: AuthService,
  roleRepository: RoleRepository,
  /**
   * Whether this person may use the deployment now (accounts/team.ts): a customer's sub-profile only
   * while it is paid for. Absent: everybody signed in with a role may, as before.
   */
  mayUse?: (
    userId: string,
  ) => Promise<{ ok: true } | { ok: false; reason: string }>,
  /**
   * The stricter check for everything but the first sign-in's own steps (F9, security review of
   * v0.1.56): a sub-profile still on the first password its administrator chose may read who they
   * are, accept the terms, finish onboarding and choose their own password, and nothing else.
   */
  mayAct?: (
    userId: string,
  ) => Promise<{ ok: true } | { ok: false; reason: string }>,
): MiddlewareHandler<{ Variables: AppVariables }> {
  return async (context, next) => {
    const session = await auth.api.getSession({
      headers: context.req.raw.headers,
      query: { disableCookieCache: true },
    });

    if (!session) {
      return context.json({ error: "Authentication required." }, 401);
    }

    const roles = session.user.role
      ? [session.user.role]
      : await roleRepository.rolesForUser(session.user.id);
    const role = roles.includes("admin")
      ? "admin"
      : roles.includes("user")
        ? "user"
        : undefined;

    if (!role) {
      return context.json({ error: "Authorization required." }, 403);
    }
    if (mayUse) {
      const standing = await mayUse(session.user.id);
      if (!standing.ok)
        return context.json(
          { error: standing.reason, code: "subprofile_inactive" },
          403,
        );
    }
    if (mayAct && !FIRST_SIGN_IN_PATHS.has(context.req.path)) {
      const standing = await mayAct(session.user.id);
      if (!standing.ok)
        return context.json(
          { error: standing.reason, code: "password_change_required" },
          403,
        );
    }

    context.set("actor", {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      image: session.user.image,
      role,
    });
    if (session.session?.id) context.set("sessionId", session.session.id);
    await next();
  };
}

export function requireAdmin(context: Context<{ Variables: AppVariables }>) {
  if (context.var.actor.role !== "admin") {
    return context.json({ error: "Administrator access required." }, 403);
  }

  return undefined;
}
