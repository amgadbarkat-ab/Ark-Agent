/**
 * The few Cloudflare Workers types the check-in uses, written here so the repository needs neither
 * `wrangler` nor `@cloudflare/workers-types` (new dependencies need Amgad's yes). They follow
 * Cloudflare's documented runtime APIs: D1, service bindings, Cron Triggers and TCP sockets.
 */

export interface D1Result<T = unknown> {
  results: T[];
  success: boolean;
  meta: {
    changes?: number;
    last_row_id?: number;
  };
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]>;
}

/** A service binding to another Worker (blackark-signer). */
export interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

export interface ScheduledController {
  cron: string;
  scheduledTime: number;
}

export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

/** `connect()` from `cloudflare:sockets` (its module is declared in sockets.d.ts). */
export type Connect = (
  address: { hostname: string; port: number },
  options?: { secureTransport?: "off" | "on" | "starttls" },
) => {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  opened: Promise<unknown>;
  close(): Promise<void>;
};
