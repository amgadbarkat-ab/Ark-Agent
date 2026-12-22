/**
 * Signing (Move 2). Licence keys, BlackArk's confirmations and add-on grants are signed by the licence
 * signer, a Worker of its own (infra/licence-signer), which alone holds the licence key and checks
 * every licence with Stripe itself. This Worker asks it exactly as the PHP does (lib.php
 * ark_signer_call): POST <signer>/sign with X-Ark-Time, X-Ark-Nonce and X-Ark-Signature, the
 * HMAC-SHA256 of "<time>.<nonce>.<body>" with `signer_secret`, and for a licence no Stripe payment
 * stands behind also `signer_admin_token`. Through the service binding `SIGNER` when there is one,
 * otherwise `signer_url`.
 *
 * What this Worker signs itself is only the self-serve trial code, with its own key
 * (`selfserve_trial_secret_key`, a Worker secret), as the PHP did. `license_secret_key` is read too,
 * for the twin test's steps from before the signer; the deployed Worker has no such secret.
 */
import { base64url, fromBase64, hmacHex, randomBytes, utf8 } from "./crypto";
import type { Config } from "./ctx";
import { isArray, phpJson, type Row } from "./php";
import type { Fetcher } from "./workers";

export type SigningKey = "licence" | "selfserve";

/** What the signer answered: its JSON on 200, otherwise null and its own code for the refusal. */
export type SignerAnswer = { answer: Row | null; code: string | null };

export interface Signer {
  /** Whether the licence signer is set up: then nothing but trial codes is signed here. */
  readonly on: boolean;
  /** The base64url signature of `payload` with a key held here, or null when there is none. */
  sign(key: SigningKey, payload: string): Promise<string | null>;
  /** ark_signer_call: asks the licence signer; `admin` for a licence signed by hand. */
  ask(kind: string, request: Row, admin?: boolean): Promise<SignerAnswer>;
}

export type SignerOptions = {
  config: Config;
  /** The service binding to blackark-signer, if the Worker has one. */
  binding?: Fetcher;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  now?: () => number;
  log?: (line: string) => void;
};

/** PKCS#8 around a 32-byte Ed25519 seed, which is how WebCrypto takes a private key. */
const PKCS8 = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04,
  0x22, 0x04, 0x20,
]);

/** A signature with a libsodium secret key (64 bytes, base64: the seed, then the public key). */
async function signLocally(
  secret: unknown,
  payload: string,
): Promise<string | null> {
  const raw = typeof secret === "string" ? fromBase64(secret) : null;
  if (raw?.length !== 64) return null;
  const der = new Uint8Array(PKCS8.length + 32);
  der.set(PKCS8);
  der.set(raw.subarray(0, 32), PKCS8.length);
  const key = await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: "Ed25519" },
    false,
    ["sign"],
  );
  return base64url(
    new Uint8Array(
      await crypto.subtle.sign(
        "Ed25519",
        key,
        utf8(payload) as Uint8Array<ArrayBuffer>,
      ),
    ),
  );
}

export function makeSigner(options: SignerOptions): Signer {
  const { config, binding } = options;
  const call = options.fetch ?? ((input, init) => fetch(input, init));
  const log = options.log ?? ((line) => console.log(line));
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  const text = (name: string) => {
    const value = config[name];
    return typeof value === "string" ? value.trim() : "";
  };
  const url = text("signer_url").replace(/\/+$/, "");
  const none: SignerAnswer = { answer: null, code: null };
  return {
    on: binding !== undefined || url !== "",
    sign: (key, payload) =>
      signLocally(
        config[
          key === "selfserve"
            ? "selfserve_trial_secret_key"
            : "license_secret_key"
        ],
        payload,
      ),
    async ask(kind, request, admin = false) {
      const secret = text("signer_secret");
      if (
        (!binding && url === "") ||
        secret.length < 32 ||
        text("signer_public_key") === ""
      ) {
        log(
          "ark-signer: the signer's secret or public key is not set: nothing is signed.",
        );
        return none;
      }
      const body = phpJson(
        { kind, ...request },
        { slashes: true, unicode: true },
      );
      const time = String(now());
      const nonce = base64url(randomBytes(18));
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-Ark-Time": time,
        "X-Ark-Nonce": nonce,
        "X-Ark-Signature": await hmacHex(secret, `${time}.${nonce}.${body}`),
      };
      if (admin) {
        const token = text("signer_admin_token");
        if (token.length < 32) {
          log(
            "ark-signer: no signer_admin_token, so a licence signed by hand cannot be asked for.",
          );
          return none;
        }
        headers.Authorization = `Bearer ${token}`;
      }
      let status = 0;
      let answer: Row | null = null;
      try {
        const init = {
          method: "POST",
          headers,
          body,
          redirect: "manual" as const,
          signal: AbortSignal.timeout(10_000),
        };
        const response = binding
          ? await binding.fetch(
              new Request("https://blackark-signer/sign", init),
            )
          : await call(`${url}/sign`, init);
        status = response.status;
        const read = await response.json().catch(() => null);
        answer = isArray(read) ? (read as Row) : null;
      } catch {
        // Not reached: refused below like any other answer that is not a 200.
      }
      if (status === 200 && answer !== null) return { answer, code: null };
      const why =
        typeof answer?.error === "string" ? answer.error : "no answer";
      log(
        `ark-signer: ${kind} for ${request.customer ?? "?"} not signed (${status}): ${why}`,
      );
      return {
        answer: null,
        code: typeof answer?.code === "string" ? answer.code : null,
      };
    },
  };
}
