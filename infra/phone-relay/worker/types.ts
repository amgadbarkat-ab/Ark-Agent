/**
 * The few Cloudflare Workers and Durable Objects types the Workers phone relay uses, written here so
 * the repository takes no `@cloudflare/workers-types` or `wrangler` (new dependencies need Amgad's
 * yes). Only what is called is declared, with the shapes Cloudflare documents. Adapted from the Ark
 * Link relay's `worker/types.ts` (#149).
 */

/** A WebSocket as the Workers runtime has it, with the Hibernation API's attachment. */
export type CfWebSocket = {
  send(data: string | ArrayBuffer | Uint8Array): void;
  close(code?: number, reason?: string): void;
  accept?(): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
  readyState?: number;
};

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
  /** Hibernation API: the runtime keeps the socket open while the object sleeps. */
  acceptWebSocket(socket: CfWebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): CfWebSocket[];
  /** A request text answered with a response text without waking the object. */
  setWebSocketAutoResponse(pair?: unknown): void;
  storage: {
    sql: SqlStorage;
    setAlarm(at: number): Promise<void> | void;
    getAlarm(): Promise<number | null> | number | null;
    deleteAlarm(): Promise<void> | void;
  };
};

export type DurableObjectId = unknown;

export type DurableObjectStub = {
  fetch(request: Request): Promise<Response>;
};

export type DurableObjectNamespace = {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): DurableObjectStub;
};

/** `connect()` from `cloudflare:sockets`. */
export type Connect = (
  address: { hostname: string; port: number },
  options?: { secureTransport?: "off" | "on" | "starttls" },
) => {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  opened: Promise<unknown>;
  close(): Promise<void>;
};

/**
 * What differs between the Workers runtime and the stand-ins the tests use: making a socket pair, the
 * auto-response pair, the 101 answer that hands the client end back, the outside world (`fetch`), the
 * mail server's TCP socket, the clock and the log.
 */
export type Platform = {
  socketPair(): { client: CfWebSocket; server: CfWebSocket };
  autoResponse(request: string, response: string): unknown;
  upgraded(client: CfWebSocket): Response;
  fetch(input: string, init?: RequestInit): Promise<Response>;
  connect?: Connect;
  log(line: string): void;
  /** A minute, its margin and the low-balance re-ask, shorter in tests. */
  timing?: {
    minuteMs?: number;
    marginMs?: number;
    refreshMs?: number;
    retryMs?: number;
    /** How long a call's audio socket may stay open without starting a call. */
    idleMediaMs?: number;
  };
};

export type Env = {
  LINE: DurableObjectNamespace;
  DIRECTORY: DurableObjectNamespace;
  /** Exactly the address Twilio is given, e.g. `https://blackark-phone.blackark.workers.dev`. */
  PUBLIC_BASE_URL: string;
  TWILIO_ACCOUNT_SID: string;
  /** Secret. */
  TWILIO_AUTH_TOKEN: string;
  /** Vonage (#109): the account's API key (not a secret), from the dashboard. Unset: no Vonage. */
  VONAGE_API_KEY?: string;
  /** The Vonage application's id (not a secret). */
  VONAGE_APPLICATION_ID?: string;
  /** Secret: the account's signature secret, which signs Vonage's webhooks (HS256). */
  VONAGE_SIGNATURE_SECRET?: string;
  /** Secret: the Vonage application's private key (PKCS#8 PEM), which signs the relay's API calls. */
  VONAGE_PRIVATE_KEY?: string;
  /** `https://blackark.uk/checkin/phone/`. Empty: no line is billed. */
  BILLING_URL?: string;
  /** Secret: the same as `relay_secret` in blackark.uk's `config.php`. Unset: no line is billed. */
  RELAY_SECRET?: string;
  /** Secret: what `cli.ts` presents for `/admin/*`. Unset: no admin. */
  ADMIN_TOKEN?: string;
  /**
   * Secret: what the Control Board presents for the read-only `GET /board/lines` (`board.ts`), and
   * nothing else: it opens no `/admin/*`, and ADMIN_TOKEN does not open the board's door. Set to the
   * admin token, it is refused. Unset: `/board/lines` answers 404.
   */
  BOARD_TOKEN?: string;
  ALERT_SMTP_HOST?: string;
  ALERT_SMTP_PORT?: string;
  ALERT_SMTP_USER?: string;
  ALERT_FROM?: string;
  /** BlackArk's own addresses, comma-separated. */
  ALERT_TO?: string;
  /** Secret: the alert mailbox's password. Unset: the alert is only recorded and logged. */
  ALERT_SMTP_PASSWORD?: string;
  /** SignalWire (#109, 16 Dec 2026): the space's address, e.g. `blackark.signalwire.com`. */
  SIGNALWIRE_SPACE?: string;
  /** SignalWire's Project ID (a UUID). Not a secret. */
  SIGNALWIRE_PROJECT_ID?: string;
  /** Secret: a SignalWire API token with the Voice scope, for hand-overs, hang-ups and dialling. */
  SIGNALWIRE_API_TOKEN?: string;
  /** Secret: the project's Signing Key, which signs SignalWire's webhooks. */
  SIGNALWIRE_SIGNING_KEY?: string;
  /** SignalWire's voice for the Greek sentences, e.g. a Greek voice from its TTS list. Optional. */
  SIGNALWIRE_SAY_VOICE?: string;
  /** Telnyx (#109): the account's webhook public key, base64, from Mission Control. Not secret. */
  TELNYX_PUBLIC_KEY?: string;
  /** Telnyx: BlackArk's Call Control app (connection) id. Not secret. */
  TELNYX_CONNECTION_ID?: string;
  /** Secret: a Telnyx API key, for the relay's commands on its own calls. */
  TELNYX_API_KEY?: string;
  /**
   * Telnyx (T2): "true" refuses a media socket upgrade without a valid Telnyx signature. "false" (the
   * default until COO's first real call shows Telnyx sends it): a signature that is there must hold.
   */
  TELNYX_REQUIRE_MEDIA_SIGNATURE?: string;
  /** Plivo's auth id (MA…), not a secret. Unset: Plivo's routes answer 503 (#109, 16 Dec 2026). */
  PLIVO_AUTH_ID?: string;
  /** Secret: Plivo's auth token; it signs Plivo's webhooks and the relay's calls to Plivo's API. */
  PLIVO_AUTH_TOKEN?: string;
  /** Where BlackArk hosts the Greek recordings Plivo plays (`sorry.mp3`, `time-up.mp3`, `out-time-up.mp3`). */
  PLIVO_AUDIO_URL?: string;
};

/** The real runtime's globals, reached only when running on Workers. */
declare const WebSocketPair: {
  new (): { 0: CfWebSocket; 1: CfWebSocket };
};
declare const WebSocketRequestResponsePair: {
  new (request: string, response: string): unknown;
};

/** The Workers runtime. `fetch` is wrapped: called unbound off an object, it throws on Workers. */
export function workersPlatform(connect?: Connect): Platform {
  return {
    socketPair() {
      const pair = new WebSocketPair();
      return { client: pair[0], server: pair[1] };
    },
    autoResponse: (request, response) =>
      new WebSocketRequestResponsePair(request, response),
    upgraded: (client) =>
      new Response(null, { status: 101, webSocket: client } as never),
    fetch: (input, init) => fetch(input, init),
    connect,
    log: (line) => console.log(line),
  };
}
