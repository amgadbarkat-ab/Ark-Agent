/**
 * Ed25519, HMAC and base64 with WebCrypto only, so the same code runs on Workers and under `bun test`.
 *
 * The licence format is the app's (shared/activation.ts, shared/trial-sign.ts): the payload is
 * base64url JSON, and the signature is Ed25519 over exactly those base64url characters, written in
 * base64url. A public key is base64 of its 32 raw bytes, as shared/license-public-key.ts has it.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The fixed DER header of an Ed25519 private key (PKCS #8), before its 32-byte seed. */
const PKCS8_PREFIX = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04,
  0x22, 0x04, 0x20,
]);

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Standard or url-safe base64, padded or not; null when it is not base64. */
export function fromBase64(text: string): Uint8Array<ArrayBuffer> | null {
  const clean = text.trim().replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) return null;
  try {
    const binary = atob(
      clean.replace(/=+$/, "") + "=".repeat((4 - (clean.length % 4)) % 4),
    );
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

export function textToBase64Url(text: string): string {
  return toBase64Url(encoder.encode(text));
}

export function base64UrlToText(text: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  const bytes = fromBase64(text);
  return bytes ? decoder.decode(bytes) : null;
}

function hex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function hmacHex(
  secret: string,
  message: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

export async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

/** Equal texts, compared through their SHA-256 in constant time, so length tells nothing either. */
export async function sameSecret(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

export type SigningKey = { key: CryptoKey; publicKey: string };

/**
 * The signing key from LICENCE_SIGNING_KEY: base64 of the 32-byte seed (new-key.ts), or of a 64-byte
 * sodium secret (seed, then the public key, which must match). Null when it is neither.
 */
export async function signingKeyFrom(
  secret: string | undefined,
): Promise<SigningKey | null> {
  const raw = secret ? fromBase64(secret) : null;
  if (!raw || (raw.length !== 32 && raw.length !== 64)) return null;
  const seed = raw.slice(0, 32);
  const der = new Uint8Array(PKCS8_PREFIX.length + 32);
  der.set(PKCS8_PREFIX);
  der.set(seed, PKCS8_PREFIX.length);
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      "pkcs8",
      der,
      { name: "Ed25519" },
      true,
      ["sign"],
    );
  } catch {
    return null;
  }
  const jwk = (await crypto.subtle.exportKey("jwk", key)) as { x?: string };
  const pub = jwk.x ? fromBase64(jwk.x) : null;
  if (pub?.length !== 32) return null;
  if (raw.length === 64 && toBase64(raw.slice(32)) !== toBase64(pub))
    return null;
  return { key, publicKey: toBase64(pub) };
}

/** The signature over exactly these characters, in base64url. */
export async function signText(key: CryptoKey, text: string): Promise<string> {
  return toBase64Url(
    new Uint8Array(
      await crypto.subtle.sign({ name: "Ed25519" }, key, encoder.encode(text)),
    ),
  );
}

/** Whether this public key (base64 of 32 bytes) signed exactly these characters. */
export async function signedBy(
  publicKey: string,
  text: string,
  signature: string,
): Promise<boolean> {
  const raw = fromBase64(publicKey);
  const sig = /^[A-Za-z0-9_-]+$/.test(signature) ? fromBase64(signature) : null;
  if (raw?.length !== 32 || !sig || sig.length !== 64) return false;
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      raw,
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      { name: "Ed25519" },
      key,
      sig,
      encoder.encode(text),
    );
  } catch {
    return false;
  }
}
