/**
 * One request's world: the settings (named as config.php named them), the D1 database, the caller's
 * address, the clock, and the outside services (Stripe and the Control Board through `fetch`, the
 * licence signer, the mail server). The Worker builds it from its bindings (worker.ts); the twin
 * harness builds it from test.sh's config.php (twin.ts).
 */
import { hmacHex } from "./crypto";
import type { Mailer } from "./mail";
import { phpJson } from "./php";
import type { Signer } from "./signer";
import type { D1Database } from "./workers";

export type Config = Record<string, unknown>;

/** fetch, as the Worker calls it (a stand-in in tests). */
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export type Param = string | number | null;

/** The SQLite calls the PHP made, on D1. */
export class Db {
  constructor(readonly d1: D1Database) {}

  private bind(query: string, params: Param[]) {
    return this.d1.prepare(query).bind(...params);
  }

  async first<T = Record<string, unknown>>(
    query: string,
    ...params: Param[]
  ): Promise<T | null> {
    return (await this.bind(query, params).first<T>()) ?? null;
  }

  async all<T = Record<string, unknown>>(
    query: string,
    ...params: Param[]
  ): Promise<T[]> {
    return (await this.bind(query, params).all<T>()).results;
  }

  /** PDO's fetchColumn: the first column of the first row, or undefined when there is none. */
  async value(query: string, ...params: Param[]): Promise<unknown> {
    const row = await this.first<Record<string, unknown>>(query, ...params);
    return row === null ? undefined : Object.values(row)[0];
  }

  /** Runs one statement; `changes` is PDO's rowCount. */
  async run(
    query: string,
    ...params: Param[]
  ): Promise<{ changes: number; lastRowId: number }> {
    const result = await this.bind(query, params).run();
    return {
      changes: result.meta.changes ?? 0,
      lastRowId: result.meta.last_row_id ?? 0,
    };
  }

  /** Several reads in one go: one query for D1's limit, however many statements. */
  async readAll(
    statements: Array<[string, ...Param[]]>,
  ): Promise<Array<Record<string, unknown>[]>> {
    const results = await this.d1.batch(
      statements.map(([query, ...params]) => this.bind(query, params)),
    );
    return results.map((result) => result.results as Record<string, unknown>[]);
  }

  /** Several statements, all or none (D1's batch is a transaction). */
  async batch(
    statements: Array<[string, ...Param[]]>,
  ): Promise<Array<{ changes: number }>> {
    const results = await this.d1.batch(
      statements.map(([query, ...params]) => this.bind(query, params)),
    );
    return results.map((result) => ({ changes: result.meta.changes ?? 0 }));
  }
}

export type CtxInit = {
  config: Config;
  db: D1Database;
  /** The caller's internet address (CF-Connecting-IP), only ever kept as a keyed hash. */
  ip: string;
  /** Whether the request reached blackark.uk over https. */
  secure: boolean;
  signer: Signer;
  mailer: Mailer;
  fetch?: Fetch;
  now?: () => number;
  log?: (line: string) => void;
  /** Lets work go on after the answer (waitUntil); without it, the answer waits for it. */
  later?: (work: Promise<unknown>) => void;
};

export class Ctx {
  readonly config: Config;
  readonly db: Db;
  readonly ip: string;
  readonly secure: boolean;
  readonly signer: Signer;
  readonly mailer: Mailer;
  readonly fetch: Fetch;
  readonly log: (line: string) => void;
  /** What a request to Stripe is for: the same one for the same occasion is done once (stripeApi). */
  stripeOnce: string | null = null;
  private readonly clock: () => number;
  private readonly later: ((work: Promise<unknown>) => void) | undefined;

  constructor(init: CtxInit) {
    this.config = init.config;
    this.db = new Db(init.db);
    this.ip = init.ip;
    this.secure = init.secure;
    this.signer = init.signer;
    this.mailer = init.mailer;
    this.fetch = init.fetch ?? ((input, options) => fetch(input, options));
    this.clock = init.now ?? (() => Math.floor(Date.now() / 1000));
    this.log = init.log ?? ((line) => console.log(line));
    this.later = init.later;
  }

  /** lib.php ark_config: the setting when it is there (even null), else the default. */
  cfg<T = unknown>(key: string, fallback?: T): T {
    return (Object.hasOwn(this.config, key) ? this.config[key] : fallback) as T;
  }

  /** A text setting, as `(string) ark_config(...)`. */
  text(key: string, fallback = ""): string {
    const value = this.cfg<unknown>(key, fallback);
    return value === null || value === undefined || value === false
      ? ""
      : String(value);
  }

  /** An integer setting, as `(int) ark_config(...)`. */
  num(key: string, fallback: number): number {
    const value = Number(this.cfg<unknown>(key, fallback));
    return Number.isFinite(value) ? Math.trunc(value) : 0;
  }

  /** Work the caller need not wait for. */
  async afterwards(work: () => Promise<unknown>): Promise<void> {
    if (!this.later) {
      await work();
      return;
    }
    this.later(
      work().catch((error) =>
        this.log(
          `ark-later: ${error instanceof Error ? error.message : error}`,
        ),
      ),
    );
  }

  /** PHP's time(). */
  time(): number {
    return this.clock();
  }

  /** The base address of the pages here, as `public_base_url` names it. */
  base(): string {
    return this.text("public_base_url", "https://blackark.uk/checkin").replace(
      /\/+$/,
      "",
    );
  }

  /** lib.php ark_address_key: the caller's address as a keyed hash, never the address itself. */
  async addressKey(): Promise<string> {
    return `ip:${await hmacHex(this.limitKey(), addressNet(this.ip))}`;
  }

  /** lib.php ark_limit_key: the key that what a limit counts by is hashed with. */
  limitKey(): string {
    return (
      this.text("buy_link_secret") ||
      this.text("relay_secret") ||
      this.text("admin_password_hash")
    );
  }
}

/**
 * ark_address_net: what a limit per address counts by. An IPv4 address as it is, and an IPv6 address by
 * its network (its first 64 bits), since one line has a whole network of them.
 */
export function addressNet(address: string): string {
  if (!address.includes(":")) return address;
  const v4 = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  const text = v4
    ? `${v4[1]}${((Number(v4[2]) << 8) | Number(v4[3])).toString(16)}:${((Number(v4[4]) << 8) | Number(v4[5])).toString(16)}`
    : address;
  const halves = text.split("::");
  const groups = (part: string | undefined) => (part ? part.split(":") : []);
  const head = groups(halves[0]);
  const tail = groups(halves[1]);
  const gap = 8 - head.length - tail.length;
  const all =
    halves.length === 1
      ? head
      : [...head, ...Array<string>(Math.max(0, gap)).fill("0"), ...tail];
  if (
    halves.length > 2 ||
    all.length !== 8 ||
    (halves.length === 2 && gap < 1) ||
    !all.every((group) => /^[0-9a-f]{1,4}$/i.test(group))
  )
    return address;
  const hex = all.map((group) => group.toLowerCase().padStart(4, "0"));
  if (hex.slice(0, 6).join("") === `${"0".repeat(20)}ffff`) {
    const [high, low] = hex.slice(6).map((group) => Number.parseInt(group, 16));
    return [high, low]
      .flatMap((pair) => [(pair as number) >> 8, (pair as number) & 255])
      .join(".");
  }
  return `${hex.slice(0, 4).join("")}/64`;
}

// ---- Answers --------------------------------------------------------------------------------------

export type Headers = Record<string, string>;

export const JSON_HEADERS: Headers = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

export const NO_INDEX: Headers = { "X-Robots-Tag": "noindex, nofollow" };

/** lib.php ark_send_security_headers, for every page a person sees. */
export const SECURITY_HEADERS: Headers = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'",
};

export function answer(
  status: number,
  body: string | null,
  headers: Headers = {},
): Response {
  return new Response(status === 204 || status === 304 ? null : body, {
    status,
    headers,
  });
}

/** `http_response_code($status); echo json_encode($body, $flags)` with the endpoint's headers. */
export function json(
  status: number,
  body: unknown,
  headers: Headers = JSON_HEADERS,
  flags: Parameters<typeof phpJson>[1] = { slashes: true, unicode: true },
): Response {
  return answer(status, phpJson(body, flags), headers);
}

/** `echo $body ? json_encode($body, …) : '{}'`: an empty answer is "{}". */
export function jsonOrEmpty(
  status: number,
  body: Record<string, unknown>,
  headers: Headers,
): Response {
  return answer(
    status,
    Object.keys(body).length
      ? phpJson(body, { slashes: true, unicode: true })
      : "{}",
    headers,
  );
}

export function html(
  status: number,
  page: string,
  headers: Headers = {},
): Response {
  return answer(status, page, {
    "Content-Type": "text/html; charset=UTF-8",
    ...headers,
  });
}

export function redirect(
  status: number,
  location: string,
  headers: Headers = {},
): Response {
  return answer(status, "", { ...headers, Location: location });
}

/**
 * The body, at most `limit` bytes: null when it is longer (PHP's 413 or 400 cases). `text` is the
 * body as UTF-8, or "\u0000" when it is not UTF-8, which no JSON parser takes (json_decode's null).
 */
export async function bodyRaw(
  request: Request,
  limit: number,
): Promise<{ bytes: Uint8Array; text: string } | null> {
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > limit) return null;
  try {
    return {
      bytes,
      text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    };
  } catch {
    return { bytes, text: "\u0000" };
  }
}

/** The body as text, at most `limit` bytes, or null when it is longer. */
export async function bodyText(
  request: Request,
  limit: number,
): Promise<string | null> {
  return (await bodyRaw(request, limit))?.text ?? null;
}

export type Handler = (request: Request, ctx: Ctx) => Promise<Response>;
