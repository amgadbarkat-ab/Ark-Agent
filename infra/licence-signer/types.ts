/**
 * The few Cloudflare Workers and Durable Objects types the licence signer uses, written here so the
 * repository takes no `@cloudflare/workers-types` or `wrangler` (new dependencies need Amgad's yes).
 * Only what is called is declared, with the shapes Cloudflare documents. As infra/phone-relay/worker.
 */

export type SqlCursor<T> = {
  toArray(): T[];
};

export type SqlStorage = {
  exec<T = Record<string, unknown>>(
    query: string,
    ...bindings: unknown[]
  ): SqlCursor<T>;
};

export type DurableObjectState = {
  storage: { sql: SqlStorage };
};

export type DurableObjectId = unknown;

export type DurableObjectStub = {
  fetch(request: Request): Promise<Response>;
};

export type DurableObjectNamespace = {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): DurableObjectStub;
};

/**
 * The Worker's settings. Secrets (`wrangler secret put NAME`, never in wrangler.toml): the signing
 * key, the Stripe key, the three tokens, and STRIPE_PRICES (not secret, but each deployment's own,
 * and a deploy never wipes a secret). The rest are in wrangler.toml, the same for every deployment.
 */
export type Env = {
  LEDGER: DurableObjectNamespace;
  /** Secret. The new licence key's private half: base64 of its 32-byte seed (new-key.ts). */
  LICENCE_SIGNING_KEY?: string;
  /** Secret. A RESTRICTED Stripe key with read access to subscriptions and checkout sessions only. */
  STRIPE_KEY?: string;
  /** Secret. Shared with blackark.uk's check-in (`signer_secret`): HMAC of every request. */
  CALLER_SECRET?: string;
  /** Secret. Opens the admin path (a licence with no Stripe payment behind it). */
  ADMIN_TOKEN?: string;
  /** Secret. Opens only GET /board/signings, for the Control Board. */
  BOARD_TOKEN?: string;
  /** Set with `wrangler secret put`: blackark.uk's `stripe_prices` as JSON. */
  STRIPE_PRICES?: string;
  /** Stripe's API; only the tests change it. */
  STRIPE_API?: string;
  /** The renewal address signed into every licence. */
  RENEW_URL?: string;
  /** Days a licence stays valid after the paid period ends (blackark.uk's license_grace_days). */
  GRACE_DAYS?: string;
  /** The public keys of licences signed before this Worker (blackark.uk's old key), space-separated. */
  LEGACY_PUBLIC_KEYS?: string;
  /** The end of the change-over from the old key: the same moment as config.php's `old_key_open_until`. */
  OLD_KEY_OPEN_UNTIL?: string;
  LIMIT_LICENCE_PER_HOUR?: string;
  LIMIT_ROUTINE_PER_HOUR?: string;
  /** Licences the board's people have signed by hand, a day. */
  LIMIT_ADMIN_PER_DAY?: string;
  /** Licences the check-in re-signs by itself by the admin path, a day. */
  LIMIT_RESIGN_PER_DAY?: string;
  ADMIN_MAX_DAYS?: string;
};

/** What the signer needs from the runtime; the tests give their own. */
export type Platform = {
  fetch: typeof fetch;
  now: () => number;
};
