import { afterAll, afterEach, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createDatabase } from "../src/db/client";
import { revokedAccess, users } from "../src/db/schema";
import { isStillHere } from "../src/people/still-here";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

/** Work on somebody's behalf goes on only while they may still use this ArkAgent. */
const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const id = `still-here-${randomUUID()}`;
const email = `${id}@example.test`;

afterEach(async () => {
  await database.delete(users).where(eq(users.id, id));
  await database.delete(revokedAccess).where(eq(revokedAccess.email, email));
});
afterAll(async () => {
  await database.$client.close();
});

test("somebody here, somebody removed, and nobody", async () => {
  expect(await isStillHere(database, id)).toBe(false);
  await database.insert(users).values({
    id,
    email: `${id}@Example.test`,
    name: "Person",
  });
  expect(await isStillHere(database, id)).toBe(true);
  await database.insert(revokedAccess).values({ email, revokedBy: "admin" });
  expect(await isStillHere(database, id)).toBe(false);
});
