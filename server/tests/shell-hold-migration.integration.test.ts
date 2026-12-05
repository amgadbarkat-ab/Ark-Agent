import { afterAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SQL } from "bun";

/**
 * Security Engineer, 5 Dec 2026 (B1, re-check M1): a rule set saved before shell commands were held
 * by default gets the shell rule once, on upgrade, and keeps everything else it had.
 */
const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? "";
const db = new SQL(url);
afterAll(() => db.close());

const migration = readFileSync(
  join(import.meta.dir, "..", "drizzle", "0085_shell_hold.sql"),
  "utf8",
);

test("a saved rule set gets the shell rule once, keeping its own rules", async () => {
  await db.begin(async (tx) => {
    await tx`CREATE TEMP TABLE "action_policy" (id text PRIMARY KEY, mode text NOT NULL, deny text[] NOT NULL, allow text[] NOT NULL, approve text[] NOT NULL DEFAULT '{}'::text[]) ON COMMIT DROP`;
    await tx.unsafe(
      `INSERT INTO "action_policy" (id, mode, deny, allow, approve) VALUES ('current', 'enforce', ARRAY['bot.id == "x"'], ARRAY['true'], ARRAY['intent == "activate"'])`,
    );
    await tx.unsafe(migration);
    await tx.unsafe(migration);
    const [row] =
      await tx`SELECT deny, allow, approve FROM "action_policy" WHERE id = 'current'`;
    expect(row.approve).toEqual([
      'intent == "activate"',
      'intent == "run_command"',
    ]);
    expect(row.deny).toEqual(['bot.id == "x"']);
    expect(row.allow).toEqual(["true"]);
  });
});
