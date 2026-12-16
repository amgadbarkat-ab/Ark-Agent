/**
 * The Workers phone relay wired to a stand-in Vonage, for its tests: the usual stand-ins
 * (`harness.ts`) plus Vonage's Voice API (checks the relay's RS256 application JWT, records every
 * request, places calls and answers modifications), signed webhooks (HS256 with the signature secret,
 * over the body's SHA-256) and Vonage's media socket. Test code only; the keys are made per run.
 */
import {
  createHash,
  createHmac,
  createVerify,
  generateKeyPairSync,
} from "node:crypto";
import type { Line } from "../core";
import { base, setup } from "./harness";
import { type FakeSocket, upgradedSocket } from "./stand-ins";

export const vonage = {
  apiKey: "abcd1234",
  applicationId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  signatureSecret: "vonage-signature-secret-for-tests-0123456789abcdef",
};

/** A key pair made for this test run only: the stand-in API checks with the public half. */
export const keys = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

/** The n-th test call's Vonage uuid, and its conversation's. */
export const uuid = (n: number) =>
  `0000aaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const conversation = (n: number) =>
  `CON-0000bbbb-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** The host Vonage names in an answer webhook's `region_url` for the tests' calls. */
export const REGION = "https://api-eu-1.vonage.com";
/** The call id the relay gives a Vonage call: `CA` + SHA-256("vonage:" + uuid), first 32 hex. */
export const vonageCallId = (n: number) =>
  `CA${createHash("sha256")
    .update(`vonage:${uuid(n)}`)
    .digest("hex")
    .slice(0, 32)}`;

const b64url = (data: Buffer | string) =>
  Buffer.from(data)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/** A signed webhook's Authorization header, as Vonage makes it; `claims` overrides any claim. */
export function signature(
  body: string,
  claims: Record<string, unknown> = {},
  options: { secret?: string; alg?: string } = {},
) {
  const header = b64url(
    JSON.stringify({ alg: options.alg ?? "HS256", typ: "JWT" }),
  );
  const payload = b64url(
    JSON.stringify({
      iat: Math.floor(Date.now() / 1000),
      jti: crypto.randomUUID(),
      iss: "Vonage",
      payload_hash: createHash("sha256").update(body).digest("hex"),
      api_key: vonage.apiKey,
      application_id: vonage.applicationId,
      ...claims,
    }),
  );
  const signed = `${header}.${payload}`;
  const mac = b64url(
    createHmac("sha256", options.secret ?? vonage.signatureSecret)
      .update(signed)
      .digest(),
  );
  return `Bearer ${signed}.${mac}`;
}

/** The claims of the relay's application JWT, or null when it is not RS256 by the test key. */
export function checkAppJwt(authorization: string | null) {
  const token = (authorization ?? "").replace(/^Bearer /, "");
  const [header, payload, mac] = token.split(".");
  if (!header || !payload || !mac) return null;
  const head = JSON.parse(Buffer.from(header, "base64url").toString());
  if (head.alg !== "RS256") return null;
  const ok = createVerify("RSA-SHA256")
    .update(`${header}.${payload}`)
    .verify(keys.publicKey, Buffer.from(mac, "base64url"));
  if (!ok) return null;
  return JSON.parse(Buffer.from(payload, "base64url").toString()) as Record<
    string,
    unknown
  >;
}

export type VonageRequest = {
  method: string;
  url: string;
  body: Record<string, unknown>;
  /** What the relay asked fetch to do with a redirect. */
  redirect?: RequestRedirect;
};

/** Vonage's API hosts: the default, and a region's as an answer webhook's `region_url` names it. */
const VONAGE_HOST =
  /^https:\/\/(api\.nexmo\.com|api-[a-z0-9-]+\.vonage\.com)\//;

export function vonageSetup(
  options: Parameters<typeof setup>[0] & {
    configured?: boolean;
    /**
     * When Vonage's signed `transfer` event reaches the event URL after a transfer: at once (the
     * default), or only when the test calls `sendTransfers()` (after the moved leg's own events).
     */
    transferEvents?: "now" | "held";
    /** Runs when the stand-in places a call, before its answer reaches the relay. */
    onCreate?: (callUuid: string) => Promise<unknown> | undefined;
  } = {},
) {
  const api: VonageRequest[] = [];
  /** Requests to any other host that carried Vonage's credentials (there must be none). */
  const elsewhere: string[] = [];
  /** Calls the stand-in API places get uuids from 900 up. */
  let next = 900;
  /** Conversations a transfer moves a leg into get numbers from 5000 up. */
  let nextConversation = 5000;
  /** Each leg's conversation now: a transfer moves the leg into a NEW one, as Vonage documents. */
  const conversations = new Map<string, string>();
  /** The eventUrl of the forwarded leg a call's NCCO connects, by the call's uuid. */
  const legUrls = new Map<string, string>();
  const heldTransfers: Record<string, unknown>[] = [];
  /** What the stand-in API answers next, when a test sets it (e.g. a redirect). */
  const answers: Response[] = [];
  const remember = (callUuid: string, ncco: unknown) => {
    for (const action of (Array.isArray(ncco) ? ncco : []) as Record<
      string,
      unknown
    >[]) {
      const endpoint = (action.endpoint as Record<string, unknown>[])?.[0];
      const url = (action.eventUrl as string[] | undefined)?.[0];
      if (action.action === "connect" && endpoint?.type === "phone" && url)
        legUrls.set(callUuid, url);
    }
  };
  const t = setup({
    ...options,
    env:
      options.configured === false
        ? {}
        : {
            VONAGE_API_KEY: vonage.apiKey,
            VONAGE_APPLICATION_ID: vonage.applicationId,
            VONAGE_SIGNATURE_SECRET: vonage.signatureSecret,
            VONAGE_PRIVATE_KEY: keys.privateKey,
          },
    api: (url, init) => {
      if (VONAGE_HOST.test(url)) return vonageApi(url, init);
      if (checkAppJwt(new Headers(init.headers).get("authorization")))
        elsewhere.push(url);
      return null;
    },
  });

  /** Vonage's Voice API, as the relay meets it. */
  async function vonageApi(url: string, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    const claims = checkAppJwt(headers.get("authorization"));
    if (!claims || claims.application_id !== vonage.applicationId)
      return new Response("{}", { status: 401 });
    const body = JSON.parse(String(init.body ?? "{}"));
    api.push({
      method: String(init.method),
      url,
      body,
      ...(init.redirect ? { redirect: init.redirect } : {}),
    });
    const set = answers.shift();
    if (set) return set;
    if (init.method === "POST" && url.endsWith("/v1/calls")) {
      const n = next++;
      conversations.set(uuid(n), conversation(n));
      await options.onCreate?.(uuid(n));
      return Response.json(
        {
          uuid: uuid(n),
          status: "started",
          direction: "outbound",
          conversation_uuid: conversation(n),
        },
        { status: 201 },
      );
    }
    const moved = /\/v1\/calls\/([0-9a-f-]{36})$/.exec(url)?.[1];
    if (init.method === "PUT" && moved && body.action === "transfer") {
      // Vonage moves the leg into a new conversation, and says so on the event URL, signed.
      const from = conversations.get(moved) ?? "";
      const to = `CON-0000cccc-0000-4000-8000-${String(nextConversation++).padStart(12, "0")}`;
      conversations.set(moved, to);
      remember(moved, (body.destination as { ncco?: unknown })?.ncco);
      const event = {
        conversation_uuid_from: from,
        conversation_uuid_to: to,
        uuid: moved,
        timestamp: new Date().toISOString(),
      };
      if (options.transferEvents === "held") heldTransfers.push(event);
      else setTimeout(() => void post("/vonage/event", event), 0);
    }
    return new Response(null, { status: 204 });
  }

  /** Vonage's transfer events held back so far, sent now. */
  async function sendTransfers() {
    for (const event of heldTransfers.splice(0))
      await post("/vonage/event", event);
  }

  async function post(
    path: string,
    body: Record<string, unknown>,
    authorization?: string | null,
  ) {
    const text = JSON.stringify(body);
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    const auth = authorization === undefined ? signature(text) : authorization;
    if (auth !== null) headers.authorization = auth;
    return t.relay(path, { method: "POST", headers, body: text });
  }

  /** Vonage's answer webhook for call n to the line, as POST JSON; the NCCO it got back. */
  async function answer(
    line: Line,
    n: number,
    from = "306912345678",
    extra: Record<string, unknown> = {},
  ) {
    conversations.set(uuid(n), conversation(n));
    const response = await post("/vonage/answer", {
      to: line.number.replace(/^\+/, ""),
      from,
      uuid: uuid(n),
      conversation_uuid: conversation(n),
      region_url: REGION,
      ...extra,
    });
    const ncco = (await response.json()) as Record<string, unknown>[];
    remember(uuid(n), ncco);
    return ncco;
  }

  /** Vonage's event webhook for an incoming call n. */
  const event = (
    line: Line,
    n: number,
    status: string,
    duration?: number,
    extra: Record<string, unknown> = {},
  ) =>
    post("/vonage/event", {
      status,
      uuid: uuid(n),
      conversation_uuid: conversations.get(uuid(n)) ?? conversation(n),
      direction: "inbound",
      from: "306912345678",
      to: line.number.replace(/^\+/, ""),
      ...(duration === undefined ? {} : { duration: String(duration) }),
      ...extra,
    });

  /** Vonage's event for an outgoing call n the relay placed. */
  const outgoingEvent = (
    line: Line,
    n: number,
    status: string,
    duration?: number,
  ) =>
    post("/vonage/event", {
      status,
      uuid: uuid(n),
      conversation_uuid: conversation(n),
      direction: "outbound",
      from: line.number.replace(/^\+/, ""),
      to: "302107654321",
      ...(duration === undefined ? {} : { duration: String(duration) }),
    });

  /**
   * The forwarded leg's event (leg uuid `leg`), in the conversation call n is in now (a new one after
   * a transfer), at the eventUrl the relay gave that leg's connect (or `/vonage/dialed` if none).
   */
  const dialed = (
    line: Line,
    n: number,
    leg: number,
    status: string,
    duration?: number,
  ) =>
    post(new URL(legUrls.get(uuid(n)) ?? `${base}/vonage/dialed`).pathname, {
      status,
      uuid: uuid(leg),
      conversation_uuid: conversations.get(uuid(n)) ?? conversation(n),
      direction: "outbound",
      from: line.number.replace(/^\+/, ""),
      to: (line.fallback ?? "").replace(/^\+/, ""),
      ...(duration === undefined ? {} : { duration: String(duration) }),
    });

  /** The websocket endpoint in an NCCO. */
  function websocketOf(ncco: Record<string, unknown>[]) {
    for (const action of ncco) {
      const endpoint = (action.endpoint as Record<string, unknown>[])?.[0];
      if (action.action === "connect" && endpoint?.type === "websocket")
        return endpoint as {
          uri: string;
          "content-type": string;
          headers: Record<string, string>;
        };
    }
    return null;
  }

  /** Vonage's media socket for the websocket an NCCO names. */
  async function media(ncco: Record<string, unknown>[]): Promise<FakeSocket> {
    const endpoint = websocketOf(ncco);
    if (!endpoint) throw new Error("no websocket in the NCCO");
    const path = new URL(endpoint.uri.replace(/^wss:/, "https:")).pathname;
    const response = await t.relay(path, {
      headers: { upgrade: "websocket" },
    });
    const socket = upgradedSocket(response);
    if (!socket) throw new Error(`no media socket: ${response.status}`);
    return socket;
  }

  /** Vonage's first message: the content type and the NCCO's headers, top level. */
  function connected(socket: FakeSocket, ncco: Record<string, unknown>[]) {
    const endpoint = websocketOf(ncco);
    socket.send(
      JSON.stringify({
        event: "websocket:connected",
        "content-type": endpoint?.["content-type"],
        ...(endpoint?.headers ?? {}),
      }),
    );
  }

  const created = () =>
    api.filter((r) => r.method === "POST" && r.url.endsWith("/v1/calls"));
  const modified = () => api.filter((r) => r.method === "PUT");

  return {
    ...t,
    api,
    elsewhere,
    answers,
    conversations,
    sendTransfers,
    post,
    answer,
    event,
    outgoingEvent,
    dialed,
    websocketOf,
    vmedia: media,
    connected,
    created,
    modified,
  };
}
