/**
 * The relay's wrangler.toml (COO, 17 Dec 2026): on the first deploy from main, the placeholder
 * TWILIO_ACCOUNT_SID = "AC____…" in [vars] overwrote the live value, and Twilio's routes answered 503
 * for a minute. A deploy replaces every [vars] entry with the file's, so the file holds only what is
 * the same for every deployment; each account's own settings are set with `wrangler secret put`,
 * which a deploy never touches.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const toml = readFileSync(join(import.meta.dir, "wrangler.toml"), "utf8");

/** The `KEY = "value"` lines of the [vars] table, comments dropped. */
function vars(): Record<string, string> {
  const start = toml.indexOf("\n[vars]\n");
  expect(start).toBeGreaterThan(-1);
  const rest = toml.slice(start + "\n[vars]\n".length);
  const end = rest.search(/^\[/m);
  const table = end === -1 ? rest : rest.slice(0, end);
  const found: Record<string, string> = {};
  for (const raw of table.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([A-Z0-9_]+)\s*=\s*"(.*)"$/.exec(line);
    expect(match, `not a plain setting: ${line}`).not.toBeNull();
    if (match?.[1]) found[match[1]] = match[2] ?? "";
  }
  return found;
}

/** Settings each deployment sets itself (`wrangler secret put`): never in [vars]. */
const ACCOUNT_SETTINGS = [
  "TWILIO_ACCOUNT_SID",
  "ALERT_SMTP_USER",
  "ALERT_FROM",
  "ALERT_TO",
  "SIGNALWIRE_SPACE",
  "SIGNALWIRE_PROJECT_ID",
  "SIGNALWIRE_SAY_VOICE",
  "TELNYX_PUBLIC_KEY",
  "TELNYX_CONNECTION_ID",
  "PLIVO_AUTH_ID",
  "PLIVO_AUDIO_URL",
  "VONAGE_API_KEY",
  "VONAGE_APPLICATION_ID",
];

describe("wrangler.toml cannot wipe a live setting on deploy", () => {
  test("[vars] holds no empty value and no placeholder", () => {
    for (const [name, value] of Object.entries(vars())) {
      expect(value, `${name} is empty`).not.toBe("");
      expect(value, `${name} is a placeholder`).not.toMatch(/_{3,}/);
    }
  });

  test("no account's own setting is in [vars]: each is set with `wrangler secret put`", () => {
    const names = Object.keys(vars());
    for (const name of ACCOUNT_SETTINGS) expect(names).not.toContain(name);
  });

  test("settings added in the dashboard are kept by a deploy (keep_vars)", () => {
    expect(toml).toMatch(/^keep_vars\s*=\s*true$/m);
  });
});
