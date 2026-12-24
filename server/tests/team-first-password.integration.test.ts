import { afterAll, beforeEach, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { createTeamService, type TeamAuthContext } from "../src/accounts/team";
import { createApp } from "../src/app";
import { createAuditStore } from "../src/audit";
import { createAuth } from "../src/auth";
import { loadConfig } from "../src/config";
import { createDatabase } from "../src/db/client";
import {
  accounts,
  agentProfiles,
  agents,
  auditEvents,
  sessions,
  subprofileAgents,
  teamMembers,
  users,
} from "../src/db/schema";
import { TEST_POOL, testDatabaseUrl } from "./support/database";
import { testEnvironment } from "./support/environment";

/**
 * A new first password for a staff member, set by the administrator (v0.1.80): through the whole server,
 * with the real sign-in library, because the lock and the emailed codes are the server's own.
 */
const ORIGIN = "http://localhost:52110";
const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const config = loadConfig(
  testEnvironment({
    DATABASE_URL: testDatabaseUrl(),
    GOOGLE_OAUTH_CLIENT_ID: undefined,
    GOOGLE_OAUTH_CLIENT_SECRET: undefined,
    INITIAL_ADMIN_EMAILS: "",
    OPENBOT_PASSWORD_SIGNIN: "true",
    TRUSTED_ORIGINS: ORIGIN,
  }),
);
const auth = createAuth(config, database, undefined, undefined, (userId) =>
  team.mayUse(userId),
);
const authContext = async () =>
  (await (auth as unknown as { $context: Promise<TeamAuthContext> })
    .$context) as TeamAuthContext;
const team = createTeamService({
  database,
  soleUser: async () => null,
  authContext,
});
const mails: { email: string; code: string }[] = [];
const none = (count: number) => Array.from({ length: count }) as never[];
const app = createApp(
  config,
  auth as never,
  { rolesForUser: async () => ["user"] },
  ...none(9),
  createAuditStore(database),
  ...none(39),
  team,
  ...none(5),
  {
    ready: async () => "ready",
    send: async (message: { email: string; code: string }) => {
      mails.push(message);
    },
  } as never,
);

const made: string[] = [];
const FIRST = "a-new-first-password";
beforeEach(async () => {
  mails.length = 0;
  await database.delete(subprofileAgents);
  await database.delete(teamMembers);
});
afterAll(async () => {
  await database.delete(subprofileAgents);
  await database.delete(teamMembers);
  if (made.length) await database.delete(users).where(inArray(users.id, made));
  await database.$client.close();
});

async function person(kind: "admin" | "subprofile") {
  const email = `first-${randomUUID()}@example.test`;
  const password = "the-old-password";
  if (kind === "admin") {
    const { userId } = await team.setup({ name: "Maria", email, password });
    made.push(userId);
    return { email, userId, password };
  }
  const context = await authContext();
  const { id: userId } = await context.internalAdapter.createUser({
    name: "Nikos",
    email,
    emailVerified: true,
  });
  made.push(userId);
  await context.internalAdapter.linkAccount({
    userId,
    providerId: "credential",
    accountId: userId,
    password: await context.password.hash(password),
  });
  await database
    .insert(teamMembers)
    .values({ userId, kind, status: "active", mustChangePassword: false });
  return { email, userId, password };
}

const call = (method: string, path: string, body: unknown, cookie = "") =>
  app.request(`http://localhost:3001${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      origin: ORIGIN,
      ...(cookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });

async function signIn(email: string, password: string) {
  const answer = await call("POST", "/api/auth/sign-in/email", {
    email,
    password,
  });
  return {
    status: answer.status,
    cookie: (answer.headers.get("set-cookie") ?? "").split(";")[0] as string,
  };
}
const setFirst = (cookie: string, userId: string, password = FIRST) =>
  call("PUT", `/api/team/members/${userId}/password`, { password }, cookie);

const passwordSetRows = (userId: string) =>
  database
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.eventType, "team.member_password_set"),
        eq(auditEvents.targetId, userId),
      ),
    );

test("the administrator sets a staff member's new first password: signed out, unlocked, codes void, own password next", async () => {
  const admin = await person("admin");
  const staff = await person("subprofile");
  const agentId = `agent-${randomUUID()}`;
  await database.insert(agents).values({
    id: agentId,
    name: "Sales",
    type: "built_in",
    configuration: {},
  });
  await database.insert(agentProfiles).values({
    agentId,
    ownerUserId: admin.userId,
    title: "",
    roleDescription: "",
    avatarSeed: agentId,
    visibility: "private",
  });
  await database.insert(subprofileAgents).values({
    agentId,
    userId: staff.userId,
    assignedBy: admin.userId,
    assignedAt: new Date(),
  });

  const { cookie } = await signIn(admin.email, admin.password);
  // They were added an hour ago, and until now nobody has set their password again.
  await database
    .update(accounts)
    .set({ createdAt: new Date(Date.now() - 3_600_000) })
    .where(eq(accounts.userId, staff.userId));
  expect((await team.me(staff.userId)).passwordSetAt).toBeNull();
  expect((await signIn(staff.email, staff.password)).status).toBe(200);
  for (let i = 0; i < 5; i++) await signIn(staff.email, `wrong-password-${i}`);
  expect((await signIn(staff.email, staff.password)).status).toBe(429);
  const asked = (await (
    await call("POST", "/api/team/password-reset", { email: staff.email })
  ).json()) as { request: string };
  for (let i = 0; i < 100 && mails.length === 0; i++) await Bun.sleep(20);
  const code = mails[0]?.code as string;

  const answer = await setFirst(cookie, staff.userId);
  expect(answer.status).toBe(200);
  expect(await answer.text()).not.toContain(FIRST);

  expect(
    await database
      .select()
      .from(sessions)
      .where(eq(sessions.userId, staff.userId)),
  ).toEqual([]);
  const late = await call("POST", "/api/team/password-reset/confirm", {
    request: asked.request,
    email: staff.email,
    code,
    password: "from-the-old-email-code",
  });
  expect(((await late.json()) as { code: string }).code).toBe("expired");
  expect((await signIn(staff.email, staff.password)).status).toBe(401);
  expect((await signIn(staff.email, FIRST)).status).toBe(200);
  // As when they were added: nothing is used until they choose their own.
  const me = await team.me(staff.userId);
  expect(me.mustChangePassword).toBe(true);
  // They are told that the administrator set it, and when.
  expect(
    Math.abs(Date.now() - Date.parse(me.passwordSetAt as string)),
  ).toBeLessThan(60_000);
  expect((await team.mayAct(staff.userId)).ok).toBe(false);
  await team.changePassword(staff.userId, FIRST, "their-own-password");
  expect((await team.me(staff.userId)).passwordSetAt).toBeNull();
  // The same person, with their employees.
  const listed = (await team.list(admin.userId)).find(
    (one) => one.userId === staff.userId,
  );
  expect(listed?.agentIds).toEqual([agentId]);

  const rows = await passwordSetRows(staff.userId);
  expect(rows.length).toBe(1);
  expect(rows[0]?.actorUserId).toBe(admin.userId);
  expect(JSON.stringify(rows)).not.toContain(FIRST);
  await database.delete(agents).where(eq(agents.id, agentId));
});

test("nobody else can, and never for an administrator or somebody removed", async () => {
  const admin = await person("admin");
  const staff = await person("subprofile");
  const colleague = await person("subprofile");
  const { cookie } = await signIn(admin.email, admin.password);
  const theirs = (await signIn(staff.email, staff.password)).cookie;

  expect((await setFirst("", staff.userId)).status).toBe(401);
  expect((await setFirst(theirs, colleague.userId)).status).toBe(403);
  expect((await setFirst(theirs, staff.userId)).status).toBe(403);
  expect((await setFirst(theirs, admin.userId)).status).toBe(403);
  expect((await setFirst(cookie, admin.userId)).status).toBe(404);
  expect((await setFirst(cookie, "nobody")).status).toBe(404);
  expect((await setFirst(cookie, staff.userId, "short")).status).toBe(400);
  await team.remove(admin.userId, colleague.userId);
  expect((await setFirst(cookie, colleague.userId)).status).toBe(404);

  // Nothing changed for anybody, and a refusal is not written down as a change.
  expect((await signIn(admin.email, admin.password)).status).toBe(200);
  expect((await signIn(staff.email, staff.password)).status).toBe(200);
  expect(await passwordSetRows(staff.userId)).toEqual([]);
  expect(await passwordSetRows(admin.userId)).toEqual([]);
});

test("somebody just added is not told that their password was set again", async () => {
  const staff = await person("subprofile");
  await database
    .update(teamMembers)
    .set({ mustChangePassword: true })
    .where(eq(teamMembers.userId, staff.userId));
  expect(await team.me(staff.userId)).toMatchObject({
    mustChangePassword: true,
    passwordSetAt: null,
  });
});
