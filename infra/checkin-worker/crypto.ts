/**
 * The cryptography blackark.uk's check-in used in PHP, on WebCrypto where it has it and written out
 * here where it does not, so every key, code, hash and sealed token made by the PHP still reads:
 * - Ed25519 verification of trial profiles, activation codes and licence keys (WebCrypto);
 * - HMAC-SHA256 and SHA-256 (WebCrypto);
 * - sodium's crypto_secretbox (XSalsa20-Poly1305) with a BLAKE2b key, for the line tokens sealed at
 *   rest (lib.php, ark_seal_line_token);
 * - bcrypt, for the admin page's password hashes (PHP's password_hash).
 * No signing key is ever here: licences and self-serve trials are signed by blackark-signer.
 */
import { BLOWFISH_P, BLOWFISH_S } from "./blowfish.gen";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function utf8(text: string): Uint8Array {
  return encoder.encode(text);
}

export function fromUtf8(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** PHP's base64_decode($text, true): null for anything that is not base64. */
export function fromBase64(text: string): Uint8Array | null {
  const clean = text.replace(/[\r\n\t ]/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1)
    return null;
  try {
    const binary = atob(clean.padEnd(Math.ceil(clean.length / 4) * 4, "="));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

export function base64url(bytes: Uint8Array): string {
  return toBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** lib.php ark_base64url_decode: only [A-Za-z0-9_-]+, else null. */
export function fromBase64url(text: string): Uint8Array | null {
  if (text === "" || !/^[A-Za-z0-9_-]+$/.test(text)) return null;
  return fromBase64(text.replace(/-/g, "+").replace(/_/g, "/"));
}

/** The text a base64url payload holds, or null. */
export function base64urlText(text: string): string | null {
  const bytes = fromBase64url(text);
  return bytes === null ? null : fromUtf8(bytes);
}

export function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

const view = (bytes: Uint8Array): ArrayBuffer =>
  bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;

export async function hmac(
  key: string | Uint8Array,
  data: string | Uint8Array,
): Promise<Uint8Array> {
  const raw = typeof key === "string" ? utf8(key) : key;
  const imported = await crypto.subtle.importKey(
    "raw",
    view(raw.length ? raw : new Uint8Array(1)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  // An empty key is HMAC with zero bytes of key, which PHP allows and WebCrypto does not: a key of
  // one zero byte is the same key once padded to the block size.
  const bytes = typeof data === "string" ? utf8(data) : data;
  return new Uint8Array(
    await crypto.subtle.sign("HMAC", imported, view(bytes)),
  );
}

/** hash_hmac('sha256', $data, $key) */
export async function hmacHex(
  key: string | Uint8Array,
  data: string | Uint8Array,
): Promise<string> {
  return hex(await hmac(key, data));
}

/** hash('sha256', $data) */
export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === "string" ? utf8(data) : data;
  return hex(
    new Uint8Array(await crypto.subtle.digest("SHA-256", view(bytes))),
  );
}

/** hash_equals: the same length and the same bytes, in time that does not depend on where they differ. */
export function hashEquals(known: string, given: string): boolean {
  const a = utf8(known);
  const b = utf8(given);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++)
    diff |= (a[i] as number) ^ (b[i] as number);
  return diff === 0;
}

/** sodium_crypto_sign_verify_detached: whether `signature` is `key`'s Ed25519 signature of `message`. */
export async function ed25519Verify(
  key: Uint8Array,
  signature: Uint8Array,
  message: string,
): Promise<boolean> {
  if (key.length !== 32 || signature.length !== 64) return false;
  try {
    const imported = await crypto.subtle.importKey(
      "raw",
      view(key),
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      "Ed25519",
      imported,
      view(signature),
      view(utf8(message)),
    );
  } catch {
    return false;
  }
}

// ---- BLAKE2b (sodium_crypto_generichash) ---------------------------------------------------------

const MASK64 = (1n << 64n) - 1n;
const B2B_IV = [
  0x6a09e667f3bcc908n,
  0xbb67ae8584caa73bn,
  0x3c6ef372fe94f82bn,
  0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n,
  0x9b05688c2b3e6c1fn,
  0x1f83d9abfb41bd6bn,
  0x5be0cd19137e2179n,
];
const SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];

const rotr64 = (x: bigint, n: bigint) => ((x >> n) | (x << (64n - n))) & MASK64;

function readWord64(block: Uint8Array, at: number): bigint {
  let value = 0n;
  for (let i = 7; i >= 0; i--)
    value = (value << 8n) | BigInt(block[at + i] as number);
  return value;
}

/** BLAKE2b with an optional key, `outLength` bytes (crypto_generichash). */
export function blake2b(
  message: Uint8Array,
  key: Uint8Array = new Uint8Array(0),
  outLength = 32,
): Uint8Array {
  if (key.length > 64 || outLength < 1 || outLength > 64)
    throw new Error("BLAKE2b: key or length out of range");
  const h = B2B_IV.slice();
  h[0] = (h[0] as bigint) ^ BigInt(0x01010000 | (key.length << 8) | outLength);
  const blocks: Uint8Array[] = [];
  const data = key.length
    ? concat(key, new Uint8Array(128 - key.length), message)
    : message;
  for (let at = 0; at < data.length || blocks.length === 0; at += 128) {
    const block = new Uint8Array(128);
    block.set(data.subarray(at, at + 128));
    blocks.push(block);
  }
  let counter = 0n;
  blocks.forEach((block, index) => {
    const last = index === blocks.length - 1;
    counter += BigInt(last ? data.length - index * 128 : 128);
    const m = Array.from({ length: 16 }, (_, i) => readWord64(block, i * 8));
    const v = [...h, ...B2B_IV];
    v[12] = (v[12] as bigint) ^ (counter & MASK64);
    v[13] = (v[13] as bigint) ^ (counter >> 64n);
    if (last) v[14] = (v[14] as bigint) ^ MASK64;
    const g = (
      a: number,
      b: number,
      c: number,
      d: number,
      x: bigint,
      y: bigint,
    ) => {
      v[a] = ((v[a] as bigint) + (v[b] as bigint) + x) & MASK64;
      v[d] = rotr64((v[d] as bigint) ^ (v[a] as bigint), 32n);
      v[c] = ((v[c] as bigint) + (v[d] as bigint)) & MASK64;
      v[b] = rotr64((v[b] as bigint) ^ (v[c] as bigint), 24n);
      v[a] = ((v[a] as bigint) + (v[b] as bigint) + y) & MASK64;
      v[d] = rotr64((v[d] as bigint) ^ (v[a] as bigint), 16n);
      v[c] = ((v[c] as bigint) + (v[d] as bigint)) & MASK64;
      v[b] = rotr64((v[b] as bigint) ^ (v[c] as bigint), 63n);
    };
    for (let round = 0; round < 12; round++) {
      const s = SIGMA[round % 10] as number[];
      const mm = (i: number) => m[s[i] as number] as bigint;
      g(0, 4, 8, 12, mm(0), mm(1));
      g(1, 5, 9, 13, mm(2), mm(3));
      g(2, 6, 10, 14, mm(4), mm(5));
      g(3, 7, 11, 15, mm(6), mm(7));
      g(0, 5, 10, 15, mm(8), mm(9));
      g(1, 6, 11, 12, mm(10), mm(11));
      g(2, 7, 8, 13, mm(12), mm(13));
      g(3, 4, 9, 14, mm(14), mm(15));
    }
    for (let i = 0; i < 8; i++)
      h[i] = (h[i] as bigint) ^ (v[i] as bigint) ^ (v[i + 8] as bigint);
  });
  const out = new Uint8Array(64);
  h.forEach((word, i) => {
    for (let b = 0; b < 8; b++)
      out[i * 8 + b] = Number((word >> BigInt(8 * b)) & 0xffn);
  });
  return out.slice(0, outLength);
}

// ---- XSalsa20-Poly1305 (sodium_crypto_secretbox) -------------------------------------------------

const rotl32 = (x: number, n: number) => ((x << n) | (x >>> (32 - n))) >>> 0;
const le32 = (b: Uint8Array, at: number) =>
  ((b[at] as number) |
    ((b[at + 1] as number) << 8) |
    ((b[at + 2] as number) << 16) |
    ((b[at + 3] as number) << 24)) >>>
  0;
const SIGMA_WORDS = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574];

function salsaRounds(x: number[]): number[] {
  const z = x.slice();
  const qr = (a: number, b: number, c: number, d: number) => {
    z[b] =
      ((z[b] as number) ^
        rotl32(((z[a] as number) + (z[d] as number)) >>> 0, 7)) >>>
      0;
    z[c] =
      ((z[c] as number) ^
        rotl32(((z[b] as number) + (z[a] as number)) >>> 0, 9)) >>>
      0;
    z[d] =
      ((z[d] as number) ^
        rotl32(((z[c] as number) + (z[b] as number)) >>> 0, 13)) >>>
      0;
    z[a] =
      ((z[a] as number) ^
        rotl32(((z[d] as number) + (z[c] as number)) >>> 0, 18)) >>>
      0;
  };
  for (let i = 0; i < 10; i++) {
    qr(0, 4, 8, 12);
    qr(5, 9, 13, 1);
    qr(10, 14, 2, 6);
    qr(15, 3, 7, 11);
    qr(0, 1, 2, 3);
    qr(5, 6, 7, 4);
    qr(10, 11, 8, 9);
    qr(15, 12, 13, 14);
  }
  return z;
}

function salsaState(key: Uint8Array, input16: Uint8Array): number[] {
  const k = (i: number) => le32(key, i * 4);
  const n = (i: number) => le32(input16, i * 4);
  return [
    SIGMA_WORDS[0] as number,
    k(0),
    k(1),
    k(2),
    k(3),
    SIGMA_WORDS[1] as number,
    n(0),
    n(1),
    n(2),
    n(3),
    SIGMA_WORDS[2] as number,
    k(4),
    k(5),
    k(6),
    k(7),
    SIGMA_WORDS[3] as number,
  ];
}

function hsalsa20(key: Uint8Array, nonce16: Uint8Array): Uint8Array {
  const z = salsaRounds(salsaState(key, nonce16));
  const out = new Uint8Array(32);
  [0, 5, 10, 15, 6, 7, 8, 9].forEach((index, i) => {
    const word = z[index] as number;
    for (let b = 0; b < 4; b++) out[i * 4 + b] = (word >>> (8 * b)) & 0xff;
  });
  return out;
}

function salsa20Stream(
  key: Uint8Array,
  nonce8: Uint8Array,
  length: number,
): Uint8Array {
  const out = new Uint8Array(length);
  const input = new Uint8Array(16);
  input.set(nonce8);
  for (let block = 0, at = 0; at < length; block++, at += 64) {
    let counter = block;
    for (let i = 8; i < 16; i++) {
      input[i] = counter & 0xff;
      counter = Math.floor(counter / 256);
    }
    const x = salsaState(key, input);
    const z = salsaRounds(x);
    for (let i = 0; i < 16; i++) {
      const word = ((z[i] as number) + (x[i] as number)) >>> 0;
      for (let b = 0; b < 4 && at + i * 4 + b < length; b++)
        out[at + i * 4 + b] = (word >>> (8 * b)) & 0xff;
    }
  }
  return out;
}

function leBig(bytes: Uint8Array): bigint {
  let value = 0n;
  for (let i = bytes.length - 1; i >= 0; i--)
    value = (value << 8n) | BigInt(bytes[i] as number);
  return value;
}

function poly1305(key: Uint8Array, message: Uint8Array): Uint8Array {
  const p = (1n << 130n) - 5n;
  const r = leBig(key.subarray(0, 16)) & 0x0ffffffc0ffffffc0ffffffc0fffffffn;
  const s = leBig(key.subarray(16, 32));
  let acc = 0n;
  for (let at = 0; at < message.length; at += 16) {
    const chunk = message.subarray(at, at + 16);
    const n = leBig(chunk) + (1n << BigInt(8 * chunk.length));
    acc = ((acc + n) * r) % p;
  }
  acc = (acc + s) & ((1n << 128n) - 1n);
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = Number((acc >> BigInt(8 * i)) & 0xffn);
  return out;
}

/** sodium_crypto_secretbox: the 16-byte tag, then the ciphertext. */
export function secretbox(
  message: Uint8Array,
  nonce: Uint8Array,
  key: Uint8Array,
): Uint8Array {
  const subkey = hsalsa20(key, nonce.subarray(0, 16));
  const stream = salsa20Stream(
    subkey,
    nonce.subarray(16, 24),
    message.length + 32,
  );
  const cipher = message.map((byte, i) => byte ^ (stream[i + 32] as number));
  return concat(poly1305(stream.subarray(0, 32), cipher), cipher);
}

/** sodium_crypto_secretbox_open: the message, or null when the tag does not hold. */
export function secretboxOpen(
  box: Uint8Array,
  nonce: Uint8Array,
  key: Uint8Array,
): Uint8Array | null {
  if (box.length < 16) return null;
  const subkey = hsalsa20(key, nonce.subarray(0, 16));
  const cipher = box.subarray(16);
  const stream = salsa20Stream(
    subkey,
    nonce.subarray(16, 24),
    cipher.length + 32,
  );
  const tag = poly1305(stream.subarray(0, 32), cipher);
  let diff = 0;
  for (let i = 0; i < 16; i++) diff |= (tag[i] as number) ^ (box[i] as number);
  if (diff !== 0) return null;
  return cipher.map((byte, i) => byte ^ (stream[i + 32] as number));
}

// ---- bcrypt (password_verify) ---------------------------------------------------------------------

const BCRYPT_ALPHABET =
  "./ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

function bcryptDecode(text: string, length: number): Uint8Array | null {
  const out: number[] = [];
  const at = (i: number) => BCRYPT_ALPHABET.indexOf(text[i] ?? "");
  for (let i = 0; i < text.length && out.length < length; i += 4) {
    const c1 = at(i);
    const c2 = at(i + 1);
    if (c1 < 0 || c2 < 0) return null;
    out.push(((c1 << 2) | ((c2 & 0x30) >> 4)) & 0xff);
    if (out.length >= length || i + 2 >= text.length) break;
    const c3 = at(i + 2);
    if (c3 < 0) return null;
    out.push((((c2 & 0x0f) << 4) | ((c3 & 0x3c) >> 2)) & 0xff);
    if (out.length >= length || i + 3 >= text.length) break;
    const c4 = at(i + 3);
    if (c4 < 0) return null;
    out.push((((c3 & 0x03) << 6) | c4) & 0xff);
  }
  return out.length === length ? Uint8Array.from(out) : null;
}

function bcryptEncode(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i] as number;
    const b2 = bytes[i + 1];
    const b3 = bytes[i + 2];
    out += BCRYPT_ALPHABET[b1 >> 2];
    out += BCRYPT_ALPHABET[((b1 & 0x03) << 4) | ((b2 ?? 0) >> 4)];
    if (b2 === undefined) break;
    out += BCRYPT_ALPHABET[((b2 & 0x0f) << 2) | ((b3 ?? 0) >> 6)];
    if (b3 === undefined) break;
    out += BCRYPT_ALPHABET[b3 & 0x3f];
  }
  return out;
}

class Blowfish {
  p = Uint32Array.from(BLOWFISH_P);
  s = BLOWFISH_S.map((box) => Uint32Array.from(box));

  f(x: number): number {
    const [s0, s1, s2, s3] = this.s as [
      Uint32Array,
      Uint32Array,
      Uint32Array,
      Uint32Array,
    ];
    const a = s0[x >>> 24] as number;
    const b = s1[(x >>> 16) & 0xff] as number;
    const c = s2[(x >>> 8) & 0xff] as number;
    const d = s3[x & 0xff] as number;
    return ((((a + b) >>> 0) ^ c) + d) >>> 0;
  }

  encrypt(l: number, r: number): [number, number] {
    const p = this.p;
    let left = l;
    let right = r;
    for (let i = 0; i < 16; i += 2) {
      left = (left ^ (p[i] as number)) >>> 0;
      right = (right ^ this.f(left)) >>> 0;
      right = (right ^ (p[i + 1] as number)) >>> 0;
      left = (left ^ this.f(right)) >>> 0;
    }
    left = (left ^ (p[16] as number)) >>> 0;
    right = (right ^ (p[17] as number)) >>> 0;
    return [right, left];
  }

  static word(data: Uint8Array, offset: { at: number }): number {
    let word = 0;
    for (let i = 0; i < 4; i++) {
      word = ((word << 8) | (data[offset.at] as number)) >>> 0;
      offset.at = (offset.at + 1) % data.length;
    }
    return word;
  }

  expand(key: Uint8Array, salt: Uint8Array | null): void {
    const keyAt = { at: 0 };
    for (let i = 0; i < 18; i++)
      this.p[i] = ((this.p[i] as number) ^ Blowfish.word(key, keyAt)) >>> 0;
    const saltAt = { at: 0 };
    let l = 0;
    let r = 0;
    const next = () => {
      if (salt) {
        l = (l ^ Blowfish.word(salt, saltAt)) >>> 0;
        r = (r ^ Blowfish.word(salt, saltAt)) >>> 0;
      }
      [l, r] = this.encrypt(l, r);
    };
    for (let i = 0; i < 18; i += 2) {
      next();
      this.p[i] = l;
      this.p[i + 1] = r;
    }
    for (const box of this.s) {
      for (let i = 0; i < 256; i += 2) {
        next();
        box[i] = l;
        box[i + 1] = r;
      }
    }
  }
}

/** bcrypt of `password` with the cost and salt of `hash`; the whole "$2y$…" text, or null. */
export function bcryptHash(password: string, hash: string): string | null {
  const match = /^\$2([abxy])\$(\d{2})\$([./A-Za-z0-9]{22})/.exec(hash);
  if (!match) return null;
  const cost = Number(match[2]);
  if (cost < 4 || cost > 31) return null;
  const salt = bcryptDecode(match[3] as string, 16);
  if (!salt) return null;
  const key = concat(utf8(password), new Uint8Array(1)).slice(0, 72);
  const bf = new Blowfish();
  bf.expand(key, salt);
  for (let i = 0; i < 2 ** cost; i++) {
    bf.expand(key, null);
    bf.expand(salt, null);
  }
  const text = utf8("OrpheanBeholderScryDoubt");
  const words = Array.from({ length: 6 }, (_, i) =>
    Blowfish.word(text, { at: i * 4 }),
  );
  for (let round = 0; round < 64; round++) {
    for (let i = 0; i < 6; i += 2) {
      const [l, r] = bf.encrypt(words[i] as number, words[i + 1] as number);
      words[i] = l;
      words[i + 1] = r;
    }
  }
  const out = new Uint8Array(24);
  words.forEach((word, i) => {
    for (let b = 0; b < 4; b++) out[i * 4 + b] = (word >>> (24 - 8 * b)) & 0xff;
  });
  return `$2${match[1]}$${match[2]}$${match[3]}${bcryptEncode(out.subarray(0, 23))}`;
}

/** password_verify for PHP's bcrypt hashes. Anything else is never a match. */
export function passwordVerify(password: string, hash: string): boolean {
  const made = bcryptHash(password, hash);
  return made !== null && made.length === hash.length && hashEquals(made, hash);
}
