/**
 * A Worker for the tests: the real createWorker with D1 on an in-memory SQLite, a clock the test
 * moves, throwaway keys made here and a mailer that keeps what it sends.
 */
import { generateKeyPairSync } from "node:crypto";
import { base64url, hmacHex, toBase64, utf8 } from "./crypto";
import type { Mail } from "./mail";
import { makeSigner } from "./signer";
import { localD1 } from "./standins";
import { createWorker, type Env } from "./worker";

/** A fresh Ed25519 key pair as libsodium writes it: 64-byte secret (seed + public), 32-byte public. */
export function sodiumKeyPair(): { secret: string; public: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const d = Buffer.from(
    privateKey.export({ format: "jwk" }).d as string,
    "base64url",
  );
  const x = Buffer.from(
    publicKey.export({ format: "jwk" }).x as string,
    "base64url",
  );
  return {
    secret: toBase64(new Uint8Array([...d, ...x])),
    public: toBase64(new Uint8Array(x)),
  };
}

export function testWorker(config: Record<string, unknown>) {
  const clock = { now: 1_800_000_000 };
  const mail: Mail[] = [];
  const { d1, db } = localD1(":memory:");
  const worker = createWorker({
    config: () => config,
    mailer: () => ({ send: async (m) => void mail.push(m) }),
    now: () => clock.now,
    sweepAfterCheckin: true,
    log: () => undefined,
  });
  const env: Env = { DB: d1 };
  const call = (path: string, init: RequestInit = {}) =>
    worker.fetch(
      new Request(`https://blackark.uk${path}`, {
        ...init,
        headers: { "cf-connecting-ip": "192.0.2.1", ...(init.headers ?? {}) },
      }),
      env,
    );
  const post = (
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
  ) =>
    call(path, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      headers,
    });
  /** A request signed as the board and the relay sign theirs. */
  const signed = async (
    path: string,
    secret: string,
    body: string,
    withNonce = true,
  ) => {
    const time = String(clock.now);
    const nonce = base64url(crypto.getRandomValues(new Uint8Array(18)));
    const signature = await hmacHex(
      secret,
      withNonce ? `${time}.${nonce}.${body}` : `${time}.${body}`,
    );
    return call(path, {
      method: "POST",
      body,
      headers: {
        "x-ark-time": time,
        "x-ark-nonce": nonce,
        "x-ark-signature": signature,
      },
    });
  };
  const stripe = async (secret: string, event: unknown) => {
    const body = JSON.stringify(event);
    const signature = await hmacHex(secret, `${clock.now}.${body}`);
    return call("/checkin/stripe/", {
      method: "POST",
      body,
      headers: { "stripe-signature": `t=${clock.now},v1=${signature}` },
    });
  };
  return {
    worker,
    env,
    clock,
    mail,
    db,
    call,
    post,
    signed,
    stripe,
    scheduled: () =>
      worker.scheduled(
        { cron: "17 3 * * *", scheduledTime: clock.now * 1000 },
        env,
      ),
  };
}

/** A trial profile or code proof, signed with a libsodium-format secret. */
export async function signedText(
  secret: string,
  data: unknown,
): Promise<{ payload: string; signature: string }> {
  const payload = base64url(utf8(JSON.stringify(data)));
  const signature = (await makeSigner({
    config: { license_secret_key: secret },
  }).sign("licence", payload)) as string;
  return { payload, signature };
}
