/**
 * The signer's settings and key script: wrangler.toml cannot wipe a live setting on deploy (the phone
 * relay's lesson, 17 Dec 2026), names no secret, keeps the old public key the app still trusts, and
 * new-key.ts never puts the private key anywhere but the pipe.
 */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LICENSE_SIGNING_PUBLIC_KEY } from "../../shared/license-public-key";
import { TRIAL_ADDONS } from "../../shared/trial";
import { publicKeyFromBase64, signedByAny } from "../../shared/trial-sign";
import { signingKeyFrom, signText } from "./crypto";
import { newKeyPair } from "./new-key";
import { ADDONS } from "./signer";

const toml = readFileSync(join(import.meta.dir, "wrangler.toml"), "utf8");

function vars(): Record<string, string> {
  const start = toml.indexOf("\n[vars]\n");
  expect(start).toBeGreaterThan(-1);
  const rest = toml.slice(start + "\n[vars]\n".length);
  const end = rest.search(/^\[/m);
  const found: Record<string, string> = {};
  for (const raw of (end === -1 ? rest : rest.slice(0, end)).split("\n")) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([A-Z0-9_]+)\s*=\s*"(.*)"$/.exec(line);
    expect(match, `not a plain setting: ${line}`).not.toBeNull();
    if (match?.[1]) found[match[1]] = match[2] ?? "";
  }
  return found;
}

describe("wrangler.toml", () => {
  test("[vars] holds no empty value, no placeholder and no secret", () => {
    const set = vars();
    for (const [name, value] of Object.entries(set)) {
      expect(value, name).not.toBe("");
      expect(value, name).not.toMatch(/_{3,}|<|>/);
    }
    for (const secret of [
      "LICENCE_SIGNING_KEY",
      "STRIPE_KEY",
      "CALLER_SECRET",
      "ADMIN_TOKEN",
      "BOARD_TOKEN",
      "STRIPE_PRICES",
    ])
      expect(Object.keys(set)).not.toContain(secret);
  });

  test("the old key it still accepts is the one the app was built with", () => {
    expect(vars().LEGACY_PUBLIC_KEYS?.split(/\s+/)).toContain(
      LICENSE_SIGNING_PUBLIC_KEY,
    );
  });

  test("a SQLite-backed Durable Object, named as main.ts exports it", () => {
    expect(toml).toContain('new_sqlite_classes = ["SignerLedger"]');
    expect(readFileSync(join(import.meta.dir, "main.ts"), "utf8")).toContain(
      "export class SignerLedger",
    );
  });

  test("the add-ons it signs are the app's", () => {
    expect(ADDONS).toEqual([...TRIAL_ADDONS]);
  });
});

describe("new-key.ts", () => {
  test("a pair whose private half the Worker signs with and whose public half the app checks", async () => {
    const pair = newKeyPair();
    const key = await signingKeyFrom(pair.privateKey);
    expect(key?.publicKey).toBe(pair.publicKey);
    const text = "eyJ2IjoxfQ";
    const signature = await signText(key!.key, text);
    expect(
      signedByAny([publicKeyFromBase64(pair.publicKey)], text, signature),
    ).toBe(true);
  });

  test("the private key goes only to the pipe; the terminal shows only the public key", () => {
    const run = spawnSync("bun", [join(import.meta.dir, "new-key.ts")], {
      encoding: "utf8",
    });
    expect(run.status).toBe(0);
    const shown = /Public key[^:]*: (\S+)/.exec(run.stderr)?.[1] ?? "";
    expect(shown).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    expect(run.stdout).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    expect(run.stderr).not.toContain(run.stdout);
  });
});
