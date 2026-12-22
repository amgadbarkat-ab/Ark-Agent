import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { PLANS as APP_PLANS } from "../../shared/plans";
import { TRIAL_ADDONS } from "../../shared/trial";
import { PROVIDER_NAMES, PROVIDERS } from "../phone-relay/core";
import { ACTIONS, PAGES } from "./capabilities";
import {
  ADDONS,
  type Covered,
  ENDPOINTS,
  ORDER_KINDS,
  PHONE_PROVIDERS,
  PLANS,
  PRICES,
  SIGNER_ENDPOINTS,
  SIGNER_TABLES,
  TABLES,
} from "./coverage";
import { ACTION_HANDLERS } from "./manage";
import { CARRIERS } from "./sources";

/**
 * Amgad, 4 Dec 2026: every release and every new feature is reflected on the Control Board, in the
 * same PR. This reads what blackark.uk and the app actually have, and fails on anything the board
 * does not cover, or covers only on paper.
 */
const checkin = join(import.meta.dir, "..", "blackark-checkin", "checkin");

function phpFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory())
      return entry === "data" ? [] : phpFiles(path);
    return entry.endsWith(".php") ? [path] : [];
  });
}
const php = phpFiles(checkin)
  .map((path) => readFileSync(path, "utf8"))
  .join("\n");
/** The tables only its Cloudflare Worker has (Move 2). */
const migrations = join(import.meta.dir, "..", "checkin-worker", "migrations");
const workerTables = readdirSync(migrations)
  .flatMap((file) => [
    ...readFileSync(join(migrations, file), "utf8").matchAll(
      /CREATE TABLE IF NOT EXISTS ([a-z_]+)/g,
    ),
  ])
  .map((match) => match[1] as string);

const found = (pattern: RegExp) =>
  [
    ...new Set([...php.matchAll(pattern)].map((match) => match[1] as string)),
  ].sort();

const board = ["board.ts", "manage.ts", "pages.ts", "training.ts"]
  .map((file) => readFileSync(join(import.meta.dir, file), "utf8"))
  .join("\n");

function check(
  what: string,
  names: readonly string[],
  manifest: Record<string, Covered>,
) {
  const missing = names.filter((name) => !(name in manifest));
  expect(missing, `${what} with no entry in coverage.ts`).toEqual([]);
  for (const [name, entry] of Object.entries(manifest)) {
    if ("internal" in entry) {
      expect(entry.internal.length, `${what} ${name}: say why`).toBeGreaterThan(
        10,
      );
      continue;
    }
    expect(PAGES[entry.page], `${what} ${name}: page`).toBeDefined();
    for (const action of entry.manage)
      expect(ACTIONS as readonly string[], `${what} ${name}`).toContain(action);
  }
}

describe("the Control Board covers everything (Amgad, 4 Dec 2026)", () => {
  test("every blackark.uk table", () => {
    check("table", found(/CREATE TABLE IF NOT EXISTS ([a-z_]+)/g), TABLES);
    expect(workerTables).toContain("stripe_events_open");
    check("Worker table", workerTables, TABLES);
  });

  test("every kind of order the buy page opens", () => {
    check("order kind", found(/'kind' => '([a-z_0-9]+)'/g), ORDER_KINDS);
  });

  test("every price the buy page sells, monthly and annual (#192)", () => {
    const sample = readFileSync(join(checkin, "config.sample.php"), "utf8");
    const buy = /'stripe_buy' => \[([\s\S]*?)\n {4}\],/.exec(sample)?.[1] ?? "";
    const keys = [...buy.matchAll(/^ {8}'([a-z_]+)' =>/gm)].map(
      (match) => match[1] as string,
    );
    expect(keys).toContain("tiers_annual");
    check("price", keys, PRICES);
  });

  test("every blackark.uk endpoint", () => {
    const folders = readdirSync(checkin).filter(
      (entry) =>
        statSync(join(checkin, entry)).isDirectory() &&
        !["data", "brand"].includes(entry),
    );
    check("endpoint", folders, ENDPOINTS);
  });

  test("every plan the app sells, and every add-on", () => {
    check(
      "plan",
      APP_PLANS.filter((plan) => plan.purchasable).map((plan) => plan.id),
      PLANS,
    );
    check("add-on", [...TRIAL_ADDONS], ADDONS);
  });

  test("every carrier the phone relay can put a line on (#109)", () => {
    check("phone provider", [...PROVIDERS], PHONE_PROVIDERS);
    // Each is named on the board as the relay names it.
    for (const provider of PROVIDERS)
      expect(CARRIERS[provider], `carrier ${provider}`).toBe(
        PROVIDER_NAMES[provider],
      );
  });

  test("every table and endpoint of the licence signer (Move 1)", () => {
    const signer = join(import.meta.dir, "..", "licence-signer");
    const code = readdirSync(signer)
      .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
      .map((name) => readFileSync(join(signer, name), "utf8"))
      .join("\n");
    const tables = [
      ...new Set(
        [...code.matchAll(/CREATE TABLE IF NOT EXISTS ([a-z_]+)/g)].map(
          (match) => match[1] as string,
        ),
      ),
    ].sort();
    expect(tables).toContain("signings");
    check("signer table", tables, SIGNER_TABLES);
    const routes = /const ROUTES = new Set\(\[([^\]]*)\]/.exec(code)?.[1] ?? "";
    const endpoints = [...routes.matchAll(/"([A-Z]+ \/[^"]*)"/g)].map(
      (match) => match[1] as string,
    );
    expect(endpoints).toContain("POST /sign");
    check("signer endpoint", endpoints, SIGNER_ENDPOINTS);
  });

  test("every page is served, and every action has a handler", () => {
    for (const [id, path] of Object.entries(PAGES)) {
      expect(board.includes(`"${path}`), `page ${id} (${path})`).toBe(true);
    }
    const handled = Object.keys(ACTION_HANDLERS).sort();
    expect(handled).toEqual(
      // The board does these two itself: cases.ts and livechat.ts, and training.ts.
      ACTIONS.filter(
        (action) => action !== "cases.write" && action !== "training.write",
      ).sort(),
    );
  });

  test("every action is in the manifest somewhere, so none is hidden", () => {
    const used = new Set(
      [
        TABLES,
        ORDER_KINDS,
        ENDPOINTS,
        PLANS,
        ADDONS,
        PRICES,
        PHONE_PROVIDERS,
      ].flatMap((manifest) =>
        Object.values(manifest).flatMap((entry) =>
          "manage" in entry ? [...entry.manage] : [],
        ),
      ),
    );
    expect(ACTIONS.filter((action) => !used.has(action))).toEqual([]);
  });
});
