/**
 * Plivo's side of the Workers relay's tests (#109, 16 Dec 2026): webhooks signed as Plivo signs them
 * (X-Plivo-Signature-V3 with a nonce, HMAC-SHA256 with the auth token), and Plivo's audio stream over
 * the stand-in runtime. The signature is made here with `node:crypto`, written from Plivo's published
 * algorithm (its signature-validation page and its SDKs' `validate_v3_signature`), independently of
 * the relay's WebCrypto code. Test code only.
 */
import { createHmac } from "node:crypto";
import type { Line } from "../core";
import { base, plivoToken, plivoUuid, setup } from "./harness";
import { type FakeSocket, upgradedSocket } from "./stand-ins";

/**
 * What Plivo signs for a POST: the URL, then, when there are fields, "?" and each field sorted by
 * name as name+value; then "." and the nonce. For a stream's WebSocket: the stream URL, "." and the
 * nonce.
 */
export function plivoSigned(
  url: string,
  params: Record<string, string> | null,
  nonce: string,
  token = plivoToken,
) {
  const fields = params
    ? Object.keys(params)
        .sort()
        .map((name) => name + params[name])
        .join("")
    : "";
  const data = `${url}${params && Object.keys(params).length > 0 ? `?${fields}` : ""}.${nonce}`;
  return createHmac("sha256", token).update(data).digest("base64");
}

let nonces = 0;

export function plivoSetup(options: Parameters<typeof setup>[0] = {}) {
  const t = setup({ plivo: true, ...options });

  /** A webhook from Plivo; `signature` null sends none, a string sends that one. */
  async function plivoPost(
    path: string,
    params: Record<string, string>,
    signature?: string | null,
    nonce = `nonce-${++nonces}`,
  ) {
    const headers: Record<string, string> = {
      "content-type": "application/x-www-form-urlencoded",
      "x-plivo-signature-v3-nonce": nonce,
    };
    if (signature !== null)
      headers["x-plivo-signature-v3"] =
        signature ?? plivoSigned(`${base}${path}`, params, nonce);
    return t.relay(path, {
      method: "POST",
      headers,
      body: new URLSearchParams(params).toString(),
    });
  }

  /** Plivo's answer webhook for an incoming call to the line (numbers as Plivo writes them). */
  const answer = (line: Line, n: number, from = "306912345678") =>
    plivoPost("/plivo/answer", {
      CallUUID: plivoUuid(n),
      From: from,
      To: line.number.replace(/^\+/, ""),
      Direction: "inbound",
      CallStatus: "ringing",
      Event: "StartApp",
    }).then((response) => response.text());

  /** Plivo's hangup webhook for an incoming call. */
  const hangup = (line: Line, n: number, callStatus: string, seconds: number) =>
    plivoPost("/plivo/hangup", {
      CallUUID: plivoUuid(n),
      From: "306912345678",
      To: line.number.replace(/^\+/, ""),
      Direction: "inbound",
      CallStatus: callStatus,
      Duration: String(seconds),
      BillDuration: String(seconds),
      Event: "Hangup",
    });

  /** Plivo's stream socket for the URL a `<Stream>` gave, signed as Plivo signs it, or the refusal. */
  async function plivoMedia(
    xml: string,
    signed = true,
    nonce = `nonce-${++nonces}`,
  ): Promise<FakeSocket | Response> {
    const url = (/<Stream[^>]*>([^<]+)<\/Stream>/.exec(xml)?.[1] ?? "").trim();
    return plivoUpgrade(url, signed, nonce);
  }

  /** A WebSocket upgrade to a stream URL, signed by Plivo with `nonce` (or unsigned), or the refusal. */
  async function plivoUpgrade(
    url: string,
    signed = true,
    nonce = `nonce-${++nonces}`,
  ): Promise<FakeSocket | Response> {
    const path = new URL(url.replace(/^wss:/, "https:")).pathname;
    const response = await t.relay(path, {
      headers: {
        upgrade: "websocket",
        "x-plivo-signature-v3-nonce": nonce,
        ...(signed
          ? { "x-plivo-signature-v3": plivoSigned(url, null, nonce) }
          : {}),
      },
    });
    return upgradedSocket(response) ?? response;
  }

  /** Starts the stream as Plivo would, with the extra headers the `<Stream>` gave. */
  function plivoStart(socket: FakeSocket, xml: string, uuid: string) {
    const headers = /extraHeaders="([^"]*)"/.exec(xml)?.[1] ?? "";
    socket.send(
      JSON.stringify({
        event: "start",
        sequenceNumber: 1,
        start: {
          callId: uuid,
          streamId: "11111111-2222-4333-8444-555555555555",
          accountId: "MAAAAAAAAAAAAAAAAAAA",
          tracks: ["inbound"],
          mediaFormat: { encoding: "audio/x-mulaw", sampleRate: 8000 },
        },
        extra_headers: headers,
      }),
    );
  }

  return {
    ...t,
    plivoPost,
    answer,
    hangup,
    plivoMedia,
    plivoUpgrade,
    plivoStart,
  };
}

/** Plivo's JSON bodies, parsed. */
export function plivoBody(entry: { body: string } | undefined) {
  return JSON.parse(entry?.body || "{}") as Record<string, unknown>;
}
