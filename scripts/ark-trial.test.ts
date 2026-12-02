import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readActivationCode } from "../shared/activation";

/**
 * `sign-license --max-agents` (Amgad, 2 Dec 2026, for Eurodiagnosi): a licence key can carry Ark Team's
 * tier, which the app has read since v0.1.49; without it a key counts as 5 per seat. With a throwaway
 * key made here, never BlackArk's.
 */
const dir = mkdtempSync(join(tmpdir(), "ark-trial-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const script = join(import.meta.dir, "ark-trial.ts");

function run(...args: string[]) {
  const result = Bun.spawnSync(["bun", script, ...args], {
    env: { ...process.env, HOME: dir },
  });
  return {
    code: result.exitCode,
    out: result.stdout.toString().trim(),
    err: result.stderr.toString(),
  };
}

const key = join(dir, "keys", "ark-trial-private.pem");
expect(run("keygen", "--dir", join(dir, "keys")).code).toBe(0);

test("an Ark Team 20 licence for one seat, ending a week before its grace ends", () => {
  const signed = run(
    "sign-license",
    "--customer",
    "demo-clinic",
    "--period-end",
    "2026-12-25T00:00:00+02:00",
    "--max-agents",
    "20",
    "--key",
    key,
  );
  expect(signed.code).toBe(0);
  const { code } = readActivationCode(signed.out);
  expect(code).toMatchObject({
    action: "license",
    customer: "demo-clinic",
    plan: "team",
    seats: 1,
    maxAgents: 20,
    validUntil: "2026-12-31T22:00:00.000Z",
  });
});

test("without --max-agents the key carries no tier, as before", () => {
  const signed = run(
    "sign-license",
    "--customer",
    "demo-clinic",
    "--period-end",
    "2026-12-25T00:00:00+02:00",
    "--key",
    key,
  );
  expect(signed.code).toBe(0);
  expect(readActivationCode(signed.out).code).not.toHaveProperty("maxAgents");
});

test("only Ark Team's tiers are accepted", () => {
  const signed = run(
    "sign-license",
    "--customer",
    "demo-clinic",
    "--period-end",
    "2026-12-25T00:00:00+02:00",
    "--max-agents",
    "15",
    "--key",
    key,
  );
  expect(signed.code).not.toBe(0);
  expect(signed.out).toBe("");
  expect(signed.err).toContain("5, 10 or 20");
});
