import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import { createAuditStore } from "../src/audit";
import { encryptSecret } from "../src/credentials";
import { createDatabase } from "../src/db/client";
import {
  auditEvents,
  credentials,
  mcpServers,
  mcpUserCredentials,
  users,
} from "../src/db/schema";
import { createPluginStore } from "../src/plugins/store";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

/**
 * Removing a connector, or a person, ends the grant at Google as well (v0.1.79). Google ends all one app
 * may do for a person at once, so a connection of theirs that stays must keep working.
 */
const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const KEY = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
const suite = randomUUID().slice(0, 8);
const [ANNA, NIKOS] = [`anna_${suite}`, `nikos_${suite}`] as const;
const DRIVE = "google-drive";
const GMAIL = "google-gmail";
const REVOKE = "https://oauth2.googleapis.com/revoke";

const asked: Array<{ revokeUrl: string; refreshToken: string }> = [];
/** What was still live here when Google was asked: it is asked first. */
const liveWhenAsked: number[] = [];
let google = true;
/** The trail is append-only: each test reads only what came after it began. */
let began = new Date();

const live = (userId: string) =>
  database
    .select({ id: credentials.id })
    .from(credentials)
    .where(
      and(
        eq(credentials.kind, "mcp_user_token"),
        eq(credentials.keyId, userId),
        isNull(credentials.revokedAt),
      ),
    );

const store = createPluginStore({
  database,
  auditStore: createAuditStore(database),
  credentials: {
    readSecret: async (id) => {
      const [row] = await database
        .select({
          encryptedValue: credentials.encryptedValue,
          revokedAt: credentials.revokedAt,
        })
        .from(credentials)
        .where(eq(credentials.id, id));
      return row ?? null;
    },
    create: async () => {
      throw new Error("not in this suite");
    },
    updateSecret: async () => {
      throw new Error("not in this suite");
    },
    revoke: async (id) => {
      const revokedAt = new Date();
      await database
        .update(credentials)
        .set({ revokedAt })
        .where(eq(credentials.id, id));
      return revokedAt;
    },
  },
  encryptionKey: KEY,
  policy: () => ({ mode: "enforce", deny: [], allow: ["true"] }),
  endGrant: async (input) => {
    asked.push(input);
    liveWhenAsked.push((await live(ANNA)).length + (await live(NIKOS)).length);
    return google;
  },
});

async function secret(
  kind: "mcp_oauth_client" | "mcp_user_token",
  provider: string,
  keyId: string,
  value: string,
) {
  const [row] = await database
    .insert(credentials)
    .values({
      kind,
      provider,
      keyId,
      metadata: {},
      encryptedValue: await encryptSecret(KEY, value),
    })
    .returning({ id: credentials.id });
  if (!row) throw new Error("not stored");
  return row.id;
}

/** Both connectors as an administrator added them, each with this app's id. */
async function servers(clients: { drive: string; gmail: string }) {
  for (const [id, url, clientId] of [
    [DRIVE, "https://www.googleapis.com/drive/v3", clients.drive],
    [GMAIL, "https://gmail.googleapis.com/gmail/v1", clients.gmail],
  ] as const)
    await database.insert(mcpServers).values({
      id,
      title: id,
      vendor: "Google",
      url,
      provenance: "first-party",
      credentialId: await secret(
        "mcp_oauth_client",
        id,
        `end-grant-${suite}-${randomUUID()}`,
        JSON.stringify({ clientId, clientSecret: "s" }),
      ),
    });
}

async function connect(userId: string, serverId: string) {
  const credentialId = await secret(
    "mcp_user_token",
    serverId,
    userId,
    `${serverId}:${userId}`,
  );
  await database
    .insert(mcpUserCredentials)
    .values({ serverId, userId, credentialId, scope: "x" });
}

/** What the trail says of each ending, newest first. */
const trail = async (userId: string) =>
  (
    await database
      .select({ target: auditEvents.targetId, payload: auditEvents.payload })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.eventType, "mcp.account_disconnected"),
          gte(auditEvents.createdAt, began),
        ),
      )
      .orderBy(desc(auditEvents.createdAt))
      .limit(50)
  )
    .map((row) => ({
      server: row.target,
      ...(row.payload as { owner: string; vendorRevocationRequested: boolean }),
    }))
    .filter((row) => row.owner === userId)
    .map((row) => [row.server, row.vendorRevocationRequested]);

async function clean() {
  await database
    .delete(mcpUserCredentials)
    .where(inArray(mcpUserCredentials.userId, [ANNA, NIKOS]));
  await database
    .delete(mcpServers)
    .where(inArray(mcpServers.id, [DRIVE, GMAIL]));
  await database
    .delete(credentials)
    .where(inArray(credentials.keyId, [ANNA, NIKOS]));
}

beforeAll(async () => {
  const there = await database
    .select({ id: mcpServers.id })
    .from(mcpServers)
    .where(inArray(mcpServers.id, [DRIVE, GMAIL]));
  // This suite removes the two connectors, so it never runs over somebody's own.
  if (there.length > 0) throw new Error("run this on an empty test database");
  for (const id of [ANNA, NIKOS])
    await database.insert(users).values({
      id,
      email: `${id}@openbot.test`,
      name: id,
      emailVerified: false,
    });
});
beforeEach(() => {
  began = new Date();
});
afterEach(async () => {
  await clean();
  asked.length = 0;
  liveWhenAsked.length = 0;
  google = true;
});
afterAll(async () => {
  await database.delete(users).where(inArray(users.id, [ANNA, NIKOS]));
});

describe("a grant ends at Google as well as here", () => {
  test("removing the last Google connector ends everybody's, before the token goes here", async () => {
    await servers({ drive: "one-app", gmail: "one-app" });
    await connect(ANNA, DRIVE);
    await connect(NIKOS, DRIVE);
    await store.removeServer(DRIVE, "admin@openbot.test");
    expect(asked.map((one) => one.refreshToken).sort()).toEqual([
      `${DRIVE}:${ANNA}`,
      `${DRIVE}:${NIKOS}`,
    ]);
    expect(asked.every((one) => one.revokeUrl === REVOKE)).toBe(true);
    expect(liveWhenAsked).toEqual([2, 2]);
    expect(await live(ANNA)).toEqual([]);
    expect(await trail(ANNA)).toEqual([[DRIVE, true]]);
  });

  test("a person's Gmail through the same app keeps working when Drive is removed, and goes with it later", async () => {
    await servers({ drive: "one-app", gmail: "one-app" });
    await connect(ANNA, DRIVE);
    await connect(ANNA, GMAIL);
    await connect(NIKOS, DRIVE);
    await store.removeServer(DRIVE, "admin@openbot.test");
    expect(asked.map((one) => one.refreshToken)).toEqual([`${DRIVE}:${NIKOS}`]);
    expect(await live(ANNA)).toHaveLength(1);
    expect(await trail(ANNA)).toEqual([[DRIVE, false]]);
    await store.removeServer(GMAIL, "admin@openbot.test");
    expect(asked.at(-1)?.refreshToken).toBe(`${GMAIL}:${ANNA}`);
    expect((await trail(ANNA))[0]).toEqual([GMAIL, true]);
  });

  test("two apps are two grants: each ends on its own", async () => {
    await servers({ drive: "app-one", gmail: "app-two" });
    await connect(ANNA, DRIVE);
    await connect(ANNA, GMAIL);
    await store.removeServer(DRIVE, "admin@openbot.test");
    expect(asked.map((one) => one.refreshToken)).toEqual([`${DRIVE}:${ANNA}`]);
  });

  test("removing a person ends all of theirs, and nobody else's", async () => {
    await servers({ drive: "one-app", gmail: "one-app" });
    await connect(ANNA, DRIVE);
    await connect(ANNA, GMAIL);
    await connect(NIKOS, GMAIL);
    expect(
      await store.retireConnectionsFor(ANNA, "admin@openbot.test"),
    ).toEqual({ retired: 2 });
    expect(asked.map((one) => one.refreshToken).sort()).toEqual([
      `${DRIVE}:${ANNA}`,
      `${GMAIL}:${ANNA}`,
    ]);
    expect(await live(NIKOS)).toHaveLength(1);
  });

  test("a person disconnects their own account, and only that one", async () => {
    await servers({ drive: "one-app", gmail: "one-app" });
    await connect(ANNA, DRIVE);
    await connect(ANNA, GMAIL);
    await connect(NIKOS, GMAIL);
    // The other one uses the same permission, so Google keeps it and the person is told.
    expect(
      await store.disconnectAccount({ serverId: DRIVE, userId: ANNA }),
    ).toEqual({ atVendor: "shared" });
    expect(asked).toEqual([]);
    expect(await live(ANNA)).toHaveLength(1);
    expect(
      await store.disconnectAccount({ serverId: GMAIL, userId: ANNA }),
    ).toEqual({ atVendor: "ended" });
    expect(asked.map((one) => one.refreshToken)).toEqual([`${GMAIL}:${ANNA}`]);
    expect(await store.connectionsFor(ANNA)).toEqual([]);
    expect(await live(NIKOS)).toHaveLength(1);
    // Nothing left to end, and nobody is nobody.
    expect(
      await store.disconnectAccount({ serverId: GMAIL, userId: ANNA }),
    ).toBeNull();
    expect(
      await store.disconnectAccount({ serverId: GMAIL, userId: "" }),
    ).toBeNull();
  });

  test("an account ended because the person's data is erased names who asked for that", async () => {
    await servers({ gmail: "one-app" });
    await connect(ANNA, GMAIL);
    await store.disconnectAccount({
      serverId: GMAIL,
      userId: ANNA,
      removedBy: "staff-1",
    });
    await connect(ANNA, GMAIL);
    await store.disconnectAccount({ serverId: GMAIL, userId: ANNA });
    const rows = await database
      .select({ payload: auditEvents.payload })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.eventType, "mcp.account_disconnected"),
          gte(auditEvents.createdAt, began),
        ),
      )
      .orderBy(auditEvents.createdAt);
    expect(
      rows.map(({ payload }) => {
        const said = payload as Record<string, unknown>;
        return [said.actor, said.owner, said.reason];
      }),
    ).toEqual([
      ["staff-1", ANNA, "person_removed"],
      [ANNA, ANNA, "self"],
    ]);
  });

  test("both accounts disconnected at the same moment still end at Google", async () => {
    await servers({ drive: "one-app", gmail: "one-app" });
    await connect(ANNA, DRIVE);
    await connect(ANNA, GMAIL);
    const both = await Promise.all(
      [DRIVE, GMAIL].map((serverId) =>
        store.disconnectAccount({ serverId, userId: ANNA }),
      ),
    );
    expect(both).toEqual([{ atVendor: "shared" }, { atVendor: "ended" }]);
    expect(asked).toHaveLength(1);
    expect(await live(ANNA)).toEqual([]);
  });

  test("a vendor that cannot be told is ended here, and the person hears that", async () => {
    google = false;
    await servers({ drive: "one-app", gmail: "one-app" });
    await connect(ANNA, DRIVE);
    expect(
      await store.disconnectAccount({ serverId: DRIVE, userId: ANNA }),
    ).toEqual({ atVendor: "standing" });
    expect(await live(ANNA)).toEqual([]);
  });

  test("Google not answering does not keep the token here, and the trail says so", async () => {
    google = false;
    await servers({ drive: "one-app", gmail: "one-app" });
    await connect(ANNA, DRIVE);
    await store.retireConnectionsFor(ANNA, "admin@openbot.test");
    expect(asked).toHaveLength(1);
    expect(await live(ANNA)).toEqual([]);
    expect(await trail(ANNA)).toEqual([[DRIVE, false]]);
  });
});
