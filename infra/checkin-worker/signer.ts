/**
 * Signing stays out of this Worker (Move 2, 16 Dec 2026): licence keys, BlackArk's confirmations and
 * add-on grants, and self-serve trial codes are signed by the `blackark-signer` Worker (branch
 * claude/licence-signer-worker), which alone holds the secret keys. This Worker sends it the exact
 * base64url payload text to sign and gets back the base64url Ed25519 signature.
 *
 * THE REQUEST (README, "The signer"). POST <signer>/sign, JSON {"key": "licence" | "selfserve",
 * "payload": "<base64url>"}, with X-Ark-Time (Unix time), X-Ark-Nonce (16 to 64 of [A-Za-z0-9_-], new
 * each time) and X-Ark-Signature (hex HMAC-SHA256 of "<time>.<nonce>.<body>" with SIGNER_SECRET), the
 * same scheme as the Control Board's. The answer is {"signature": "<base64url>"}. Through a service
 * binding (`SIGNER`) when there is one, otherwise SIGNER_URL.
 *
 * Every signature that comes back is checked here against the public key it must verify with before
 * it is used, so a wrong answer never reaches a customer as a key.
 */
import {
  base64url,
  ed25519Verify,
  fromBase64,
  fromBase64url,
  hmacHex,
  randomBytes,
} from "./crypto";
import type { Fetcher } from "./workers";

export type SigningKey = "licence" | "selfserve";

export interface Signer {
  /** The base64url signature of `payload` with that key, or null when it cannot be signed now. */
  sign(key: SigningKey, payload: string): Promise<string | null>;
}

export const NO_SIGNER: Signer = { sign: async () => null };

export type SignerOptions = {
  /** The service binding to blackark-signer, if the Worker has one. */
  binding?: Fetcher;
  /** Its address otherwise, e.g. https://blackark-signer.<account>.workers.dev */
  url?: string;
  secret: string;
  /** The public key each signature must verify with, base64, per signing key. */
  publicKeys: Partial<Record<SigningKey, string>>;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  log?: (line: string) => void;
};

export function httpSigner(options: SignerOptions): Signer {
  const call = options.fetch ?? ((input, init) => fetch(input, init));
  const log = options.log ?? ((line) => console.log(line));
  return {
    async sign(key, payload) {
      const publicKey = fromBase64(options.publicKeys[key] ?? "");
      if (
        options.secret.length < 32 ||
        publicKey?.length !== 32 ||
        (!options.binding && !options.url)
      )
        return null;
      const body = JSON.stringify({ key, payload });
      const time = String(Math.floor(Date.now() / 1000));
      const nonce = base64url(randomBytes(18));
      const headers = {
        "Content-Type": "application/json",
        "X-Ark-Time": time,
        "X-Ark-Nonce": nonce,
        "X-Ark-Signature": await hmacHex(
          options.secret,
          `${time}.${nonce}.${body}`,
        ),
      };
      const address = `${(options.url ?? "https://blackark-signer").replace(/\/+$/, "")}/sign`;
      try {
        const request = new Request(address, { method: "POST", headers, body });
        const response = options.binding
          ? await options.binding.fetch(request)
          : await call(address, {
              method: "POST",
              headers,
              body,
              signal: AbortSignal.timeout(10_000),
            });
        const answer = (await response.json().catch(() => null)) as {
          signature?: unknown;
        } | null;
        const signature =
          typeof answer?.signature === "string" ? answer.signature : "";
        const bytes = fromBase64url(signature);
        if (
          !response.ok ||
          !bytes ||
          !(await ed25519Verify(publicKey, bytes, payload))
        ) {
          log(
            `ark-signer: the signer did not sign a ${key} payload (HTTP ${response.status}).`,
          );
          return null;
        }
        return signature;
      } catch (error) {
        log(
          `ark-signer: the signer could not be reached: ${error instanceof Error ? error.message : error}`,
        );
        return null;
      }
    },
  };
}
