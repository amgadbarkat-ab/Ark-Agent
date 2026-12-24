import { afterAll, beforeEach, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { createTeamService, type TeamAuthContext } from "../src/accounts/team";
import { createAuth } from "../src/auth";
import {
  createPasswordReset,
  type PasswordMail,
  passwordResetRoutes,
} from "../src/auth/password-reset";
import { loadConfig } from "../src/config";
import { createDatabase } from "../src/db/client";
import {
  accounts,
  sessions,
  subprofileAgents,
  teamMembers,
  users,
} from "../src/db/schema";
import { TEST_POOL, testDatabaseUrl } from "./support/database";
import { testEnvironment } from "./support/environment";

/**
 * A new password with a code sent to the registered email (v0.1.80), over HTTP, with the real sign-in
 * library and database. Only BlackArk's mail service is a stand-in: it keeps what it was asked to send.
 */
const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const auth = createAuth(
  loadConfig(
    testEnvironment({
      DATABASE_URL: testDatabaseUrl(),
      GOOGLE_OAUTH_CLIENT_ID: undefined,
      GOOGLE_OAUTH_CLIENT_SECRET: undefined,
      INITIAL_ADMIN_EMAILS: "",
      OPENBOT_PASSWORD_SIGNIN: "true",
      TRUSTED_ORIGINS: "http://localhost:52110",
    }),
  ),
  database,
);
const authContext = async () =>
  (await (auth as unknown as { $context: Promise<TeamAuthContext> })
    .$context) as TeamAuthContext;
const team = createTeamService({
  database,
  soleUser: async () => null,
  authContext,
});
const emails: string[] = [];
const OLD = "the-old-password";
const NEW = "a-brand-new-password";

beforeEach(async () => {
  await database.delete(subprofileAgents);
  await database.delete(teamMembers);
});
afterAll(async () => {
  await database.delete(teamMembers);
  const ids = emails.length
    ? (
        await database
          .select({ id: users.id })
          .from(users)
          .where(inArray(users.email, emails))
      ).map((one) => one.id)
    : [];
  if (ids.length) {
    await database.delete(sessions).where(inArray(sessions.userId, ids));
    await database.delete(accounts).where(inArray(accounts.userId, ids));
    await database.delete(users).where(inArray(users.id, ids));
  }
  await database.$client.close();
});

async function person(kind: "admin" | "subprofile" = "admin") {
  const email = `reset-${randomUUID()}@example.test`;
  emails.push(email);
  if (kind === "admin") {
    const { userId } = await team.setup({
      name: "Maria",
      email,
      password: OLD,
    });
    return { email, userId };
  }
  const context = await authContext();
  const { id: userId } = await context.internalAdapter.createUser({
    name: "Nikos",
    email,
    emailVerified: true,
  });
  await context.internalAdapter.linkAccount({
    userId,
    providerId: "credential",
    accountId: userId,
    password: await context.password.hash(OLD),
  });
  await database.insert(teamMembers).values({
    userId,
    kind: "subprofile",
    status: "active",
    mustChangePassword: true,
  });
  return { email, userId };
}

const signIn = async (email: string, password: string) =>
  (
    await auth.handler(
      new Request("http://localhost:3001/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:52110",
        },
        body: JSON.stringify({ email, password }),
      }),
    )
  ).status;

const sessionsOf = async (userId: string) =>
  (await database.select().from(sessions).where(eq(sessions.userId, userId)))
    .length;

/** An ArkAgent whose mail service answers `ready`, on a clock the test moves. */
function install(ready: Awaited<ReturnType<PasswordMail["ready"]>> = "ready") {
  const sent: { email: string; code: string; language: string }[] = [];
  const events: Record<string, unknown>[] = [];
  const unlocked: string[] = [];
  const state = { now: Date.now(), ready, asker: "window" };
  const reset = createPasswordReset({
    team,
    mail: {
      ready: async () => state.ready,
      send: async (message) => {
        sent.push(message);
      },
    },
    now: () => state.now,
    audit: async (event) => {
      events.push(event);
    },
    onReset: (person) => {
      unlocked.push(person.email);
    },
  });
  const app = new Hono();
  app.route(
    "/api/team/password-reset",
    passwordResetRoutes(reset, () => ({
      scope:
        state.asker === "window" || state.asker === "local"
          ? state.asker
          : ("office" as const),
      who: state.asker,
    })),
  );
  const post = async (path: string, body: unknown) => {
    const response = await app.request(`/api/team/password-reset${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      body: (await response.json()) as Record<string, string>,
    };
  };
  const ask = (email: string) => post("", { email, language: "en" });
  const confirm = (
    request: string | undefined,
    email: string,
    code: string,
    password = NEW,
  ) => post("/confirm", { request, email, code, password });
  /** The email goes out after the answer. */
  const mailed = async (count = 1) => {
    for (let i = 0; i < 100 && sent.length < count; i++) await Bun.sleep(20);
    expect(sent.length).toBe(count);
    return sent[count - 1] as (typeof sent)[number];
  };
  return { sent, events, unlocked, state, ask, confirm, mailed };
}

const wrongFor = (code: string) =>
  code === "00000000" ? "11111111" : "00000000";

test("the emailed code sets a new password, ends every session, lifts the lock, and works once", async () => {
  const { email, userId } = await person();
  await signIn(email, OLD);
  await signIn(email, OLD);
  expect(await sessionsOf(userId)).toBe(2);
  const ark = install();
  // Written as people write it: the email goes to the address registered, not to the one typed.
  const asked = await ark.ask(`  ${email.toUpperCase()} `);
  expect(asked.status).toBe(200);
  const mail = await ark.mailed();
  expect(mail.email).toBe(email);
  expect(mail.code).toMatch(/^\d{8}$/);
  expect(mail.language).toBe("en");
  expect(JSON.stringify(asked.body)).not.toContain(mail.code);

  const done = await ark.confirm(
    asked.body.request,
    email,
    `${mail.code.slice(0, 4)} ${mail.code.slice(4)}`,
  );
  expect(done).toEqual({ status: 200, body: { email } });
  expect(await sessionsOf(userId)).toBe(0);
  expect(ark.unlocked).toEqual([email]);
  expect(await signIn(email, OLD)).toBe(401);
  expect(await signIn(email, NEW)).toBe(200);
  // Written down for the administrator, without the code or a password.
  expect(ark.events.map((event) => event.eventType)).toEqual([
    "team.password_code_sent",
    "team.password_reset",
  ]);
  expect(JSON.stringify(ark.events)).not.toContain(mail.code);
  expect(JSON.stringify(ark.events)).not.toContain(NEW);

  const twice = await ark.confirm(
    asked.body.request,
    email,
    mail.code,
    "another-password",
  );
  expect(twice.body.code).toBe("expired");
});

test("a staff member resets their own first password and is not asked to change it again", async () => {
  await person();
  const staff = await person("subprofile");
  const ark = install();
  const asked = await ark.ask(staff.email);
  const { code } = await ark.mailed();
  expect(
    (await ark.confirm(asked.body.request, staff.email, code)).status,
  ).toBe(200);
  expect((await team.me(staff.userId)).mustChangePassword).toBe(false);
});

test("an address that is not registered, or a removed person's, gets the same answers and no email", async () => {
  const { email } = await person();
  const gone = await person("subprofile");
  await database
    .update(teamMembers)
    .set({ status: "removed" })
    .where(eq(teamMembers.userId, gone.userId));
  const ark = install();
  const answers = [];
  for (const address of [email, "stranger@example.test", gone.email]) {
    const asked = await ark.ask(address);
    const known = address === email ? (await ark.mailed()).code : "12345678";
    const tries = [];
    for (let i = 0; i < 6; i++)
      tries.push(
        await ark.confirm(asked.body.request, address, wrongFor(known)),
      );
    answers.push({
      status: asked.status,
      keys: Object.keys(asked.body),
      length: asked.body.request?.length,
      tries,
    });
  }
  expect(answers[1]).toEqual(answers[0] as (typeof answers)[number]);
  expect(answers[2]).toEqual(answers[0] as (typeof answers)[number]);
  await Bun.sleep(100);
  expect(ark.sent.length).toBe(1);
});

test("five wrong codes end a code, and so do ten minutes", async () => {
  const { email } = await person();
  const ark = install();
  const first = await ark.ask(email);
  const { code } = await ark.mailed();
  for (let i = 0; i < 5; i++)
    expect(
      (await ark.confirm(first.body.request, email, wrongFor(code))).body.code,
    ).toBe("wrong");
  expect((await ark.confirm(first.body.request, email, code)).body.code).toBe(
    "expired",
  );
  const second = await ark.ask(email);
  const late = await ark.mailed(2);
  ark.state.now += 10 * 60_000 + 1;
  expect(
    (await ark.confirm(second.body.request, email, late.code)).body.code,
  ).toBe("expired");
  expect(await signIn(email, OLD)).toBe(200);
});

test("a code works only with the request it was made for, and only for its own address", async () => {
  const { email } = await person();
  const other = await person("subprofile");
  const ark = install();
  const mine = await ark.ask(email);
  const { code } = await ark.mailed();
  const theirs = await ark.ask(other.email);
  await ark.mailed(2);
  expect((await ark.confirm(theirs.body.request, email, code)).status).toBe(
    400,
  );
  expect((await ark.confirm(mine.body.request, other.email, code)).status).toBe(
    400,
  );
  expect((await ark.confirm(undefined, email, code)).status).toBe(400);
  expect((await ark.confirm(mine.body.request, email, code)).status).toBe(200);
});

test("staff reset their own from any page: this computer, the office network or the relay", async () => {
  await person();
  const staff = await person("subprofile");
  let count = 0;
  for (const asker of ["window", "local", "192.168.1.20", "relay"]) {
    const ark = install();
    ark.state.asker = asker;
    const asked = await ark.ask(staff.email);
    const { code } = await ark.mailed();
    count += 1;
    expect(
      (
        await ark.confirm(
          asked.body.request,
          staff.email,
          code,
          `staff-password-${count}`,
        )
      ).status,
    ).toBe(200);
  }
});

test("a password the sign-in would refuse does not use the code up", async () => {
  const { email } = await person();
  const ark = install();
  const asked = await ark.ask(email);
  const { code } = await ark.mailed();
  const short = await ark.confirm(asked.body.request, email, code, "short");
  expect(short.status).toBe(400);
  expect(short.body.code).toBe("password");
  expect((await ark.confirm(asked.body.request, email, code)).status).toBe(200);
});

test("without BlackArk's mail service nobody is told a code was sent, registered or not", async () => {
  const { email } = await person();
  for (const [ready, status] of [
    ["offline", 503],
    ["unavailable", 503],
    ["inactive", 409],
    ["busy", 429],
  ] as const) {
    const ark = install(ready);
    const known = await ark.ask(email);
    const unknown = await ark.ask("stranger@example.test");
    expect(known.status).toBe(status);
    expect(known.body.code).toBe(ready);
    expect(unknown).toEqual(known);
    expect(ark.sent.length).toBe(0);
  }
});

test("one address, and one computer, can ask only so often, and the office network cannot use up this computer's own", async () => {
  await person();
  const { email } = await person("subprofile");
  const ark = install();
  // Each of these is counted apart: the office network, another page here, and ArkAgent's own window.
  for (const asker of ["192.168.1.20", "local"]) {
    ark.state.asker = asker;
    for (let i = 0; i < 3; i++) expect((await ark.ask(email)).status).toBe(200);
    expect((await ark.ask(email)).status).toBe(429);
  }
  ark.state.asker = "window";
  expect((await ark.ask(email)).status).toBe(200);
  // One computer, whatever addresses it asks for.
  for (let i = 0; i < 9; i++)
    expect((await ark.ask(`s${i}@example.test`)).status).toBe(200);
  expect((await ark.ask("s10@example.test")).status).toBe(429);
});
