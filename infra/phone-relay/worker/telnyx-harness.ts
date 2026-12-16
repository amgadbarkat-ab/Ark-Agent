/**
 * Telnyx stand-ins for the Workers relay's tests, on top of `harness.ts`: an Ed25519 key pair made
 * here (the relay is given only its public half, as COO gives it Telnyx's), signed Call Control
 * webhooks, a stand-in Telnyx API that records every command, and Telnyx's media socket. Test code
 * only; no real key, no Telnyx account.
 */
import type { Line } from "../core";
import { demoLine, setup, until } from "./harness";
import { type FakeSocket, upgradedSocket } from "./stand-ins";

export const connectionId = "1494404757140276705";
export const apiKey = "KEY-for-tests-only";
export const telnyxLine: Line = {
  ...demoLine,
  name: "telnyx-shop",
  number: "+302102222222",
  tokenSha256: demoLine.tokenSha256,
  fallback: "+306922222222",
  provider: "telnyx",
};
export const ccid = (n: number) => `v3:test-call-control-id-${n}`;

const encoder = new TextEncoder();
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

/** What a client_state holds, decoded. */
export function state(text: string | undefined): Record<string, unknown> {
  try {
    return JSON.parse(Buffer.from(text ?? "", "base64").toString("utf8"));
  } catch {
    return {};
  }
}

/** Ways a test changes what the stand-in Telnyx API does. */
export type TelnyxApiHooks = {
  /** Runs while POST /calls is still waiting for its answer, with the new call's id and the body. */
  onDial?: (call: string, body: Record<string, unknown>) => Promise<void>;
  /** Answers a request instead of the stand-in's "ok" (e.g. a failure, or a redirect). */
  reply?: (entry: {
    action: string;
    call: string;
    body: Record<string, unknown>;
  }) => Response | undefined;
};

export async function telnyxSetup(
  options: Parameters<typeof setup>[0] = {},
  hooks: TelnyxApiHooks = {},
) {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const publicKey = b64(
    new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
  );
  const sign = async (text: string) =>
    b64(
      new Uint8Array(
        await crypto.subtle.sign(
          { name: "Ed25519" },
          pair.privateKey,
          encoder.encode(text),
        ),
      ),
    );
  /** Every command sent to Telnyx: the action (or "dial"), the call it names, and its body. */
  const api: {
    url: string;
    action: string;
    call: string;
    body: Record<string, unknown>;
    auth: string;
    /** The request's redirect mode: a credentialed request never follows one. */
    redirect?: string;
  }[] = [];
  let next = 900;
  const t = setup({
    ...options,
    api: (url, init) => {
      if (!url.startsWith("https://api.telnyx.com/")) return undefined;
      const redirect = init.redirect;
      const body = JSON.parse(String(init.body ?? "{}"));
      const auth = String(
        (init.headers as Record<string, string>)?.authorization ?? "",
      );
      const action = /\/actions\/([a-z_]+)$/.exec(url)?.[1];
      const call = decodeURIComponent(
        /\/calls\/([^/]+)\/actions/.exec(url)?.[1] ?? "",
      );
      if (url === "https://api.telnyx.com/v2/calls") {
        const id = ccid(next++);
        api.push({ url, action: "dial", call: id, body, auth, redirect });
        const own = hooks.reply?.({ action: "dial", call: id, body });
        if (own) return own;
        return (async () => {
          await hooks.onDial?.(id, body);
          return Response.json({
            data: { record_type: "call", call_control_id: id, is_alive: false },
          });
        })();
      }
      api.push({ url, action: action ?? "?", call, body, auth, redirect });
      return (
        hooks.reply?.({ action: action ?? "?", call, body }) ??
        Response.json({ data: { result: "ok" } })
      );
    },
  });
  Object.assign(t.env, {
    TELNYX_PUBLIC_KEY: publicKey,
    TELNYX_API_KEY: apiKey,
    TELNYX_CONNECTION_ID: connectionId,
  });

  let eventNumber = 0;
  /** A Call Control webhook, signed as Telnyx signs it, or as a test says. */
  async function webhook(
    eventType: string,
    payload: Record<string, unknown>,
    options: {
      at?: number;
      id?: string;
      signature?: string | null;
      timestamp?: number;
    } = {},
  ) {
    const body = JSON.stringify({
      data: {
        record_type: "event",
        event_type: eventType,
        id: options.id ?? `event-${++eventNumber}`,
        occurred_at: new Date(options.at ?? Date.now()).toISOString(),
        payload: { connection_id: connectionId, ...payload },
      },
      meta: { attempt: 1, delivered_to: "https://relay/telnyx/webhook" },
    });
    const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (options.signature !== null) {
      headers["telnyx-timestamp"] = String(timestamp);
      headers["telnyx-signature-ed25519"] =
        options.signature ?? (await sign(`${timestamp}|${body}`));
    }
    return t.relay("/telnyx/webhook", { method: "POST", headers, body });
  }

  /** An incoming call to a number, as Telnyx first reports it (parked, not answered). */
  const incoming = (n: number, to: string, from = "+306912345678") =>
    webhook("call.initiated", {
      call_control_id: ccid(n),
      call_leg_id: `leg-${n}`,
      call_session_id: `session-${n}`,
      direction: "incoming",
      state: "parked",
      from,
      to,
    });

  /** The commands sent so far for one call. */
  const commands = (call: string) =>
    api.filter((entry) => entry.call === call).map((entry) => entry.action);

  /** Telnyx's media socket for the stream URL the relay gave, with its signed upgrade headers. */
  async function media(
    streamUrl: string,
    signature?: string | null,
  ): Promise<FakeSocket | Response> {
    const timestamp = Math.floor(Date.now() / 1000);
    const headers: Record<string, string> = { upgrade: "websocket" };
    if (signature !== null) {
      headers["telnyx-timestamp"] = String(timestamp);
      headers["telnyx-signature-ed25519"] =
        signature ?? (await sign(`${timestamp}|${streamUrl}`));
    }
    const path = new URL(streamUrl.replace(/^wss:/, "https:")).pathname;
    const response = await t.relay(path, { headers });
    return upgradedSocket(response) ?? response;
  }

  /** Starts the stream as Telnyx does, with the client_state of the command that set it up. */
  function start(
    socket: FakeSocket,
    call: string,
    clientState: unknown,
    encoding = "PCMU",
  ) {
    socket.send(JSON.stringify({ event: "connected", version: "1.0.0" }));
    socket.send(
      JSON.stringify({
        event: "start",
        sequence_number: "1",
        stream_id: "stream-1",
        start: {
          user_id: "user-1",
          call_control_id: call,
          call_session_id: "session",
          from: "+306912345678",
          to: telnyxLine.number,
          client_state: clientState,
          media_format: { encoding, sample_rate: 8000, channels: 1 },
        },
      }),
    );
  }

  /** Answers the call's command of one kind, once it has been sent. */
  async function sent(call: string, action: string) {
    await until(() =>
      api.some((entry) => entry.call === call && entry.action === action),
    );
    return api.find(
      (entry) => entry.call === call && entry.action === action,
    ) as (typeof api)[number];
  }

  /** Telnyx reports the call answered, with the client_state of the relay's answer command. */
  async function pickUp(call: string, at = Date.now()) {
    const answer = await sent(call, "answer");
    return webhook(
      "call.answered",
      { call_control_id: call, client_state: answer.body.client_state },
      { at },
    );
  }

  return {
    ...t,
    api,
    pickUp,
    publicKey,
    sign,
    webhook,
    incoming,
    commands,
    media,
    start,
    sent,
  };
}
