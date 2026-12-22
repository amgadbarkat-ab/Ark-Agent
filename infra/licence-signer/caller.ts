/**
 * Who may ask the signer: checked in the Worker, before its one Durable Object is reached, so a
 * request that proves nothing costs the object nothing (v0.1.78). The object checks the same again
 * (signer.ts), with what only it can know: that a nonce is new.
 */
import { hmacHex, sameSecret } from "./crypto";
import type { Env } from "./types";

/** Seconds a signed request may be old, or ahead. */
export const FRESH_SECONDS = 300;

/** Why blackark.uk's signature on this request is not accepted; null when it is. */
export async function callerRefusal(
  headers: Headers,
  body: string,
  env: Env,
  now: number,
): Promise<string | null> {
  const secret = env.CALLER_SECRET?.trim() ?? "";
  const time = headers.get("x-ark-time") ?? "";
  const nonce = headers.get("x-ark-nonce") ?? "";
  const signature = headers.get("x-ark-signature") ?? "";
  if (
    secret.length < 32 ||
    !/^\d{1,12}$/.test(time) ||
    !/^[A-Za-z0-9_-]{16,64}$/.test(nonce) ||
    !(await sameSecret(
      await hmacHex(secret, `${time}.${nonce}.${body}`),
      signature,
    ))
  )
    return "Bad signature.";
  if (Math.abs(now / 1000 - Number(time)) > FRESH_SECONDS)
    return "Stale request.";
  return null;
}

/** Whether the request carries the Control Board's own read-only token. */
export async function boardAllowed(
  headers: Headers,
  env: Env,
): Promise<boolean> {
  const header = headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const board = env.BOARD_TOKEN?.trim() ?? "";
  if (!token || board.length < 32) return false;
  // A board token set to a token that signs would let the board sign: it opens nothing.
  for (const other of [env.ADMIN_TOKEN, env.CALLER_SECRET])
    if (other?.trim() && (await sameSecret(board, other.trim()))) return false;
  return sameSecret(token, board);
}
