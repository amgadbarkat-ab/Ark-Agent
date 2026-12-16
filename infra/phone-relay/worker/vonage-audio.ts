/**
 * Audio between Vonage and the install (#109, 16 Dec 2026). Vonage's media socket carries raw 16-bit
 * signed little-endian PCM (`audio/l16`) at 8 or 16 kHz, one binary message per 20 ms. The install
 * gets, from every provider, exactly what Twilio sends: G.711 μ-law at 8 kHz, base64. Pure
 * TypeScript, no dependency; a 20 ms frame costs a few microseconds.
 */

const BIAS = 0x84;
const CLIP = 32635;

/** G.711 μ-law: one code to a 16-bit sample. */
export function muLawDecode(code: number): number {
  const u = ~code & 0xff;
  const exponent = (u >> 4) & 0x07;
  const magnitude = ((((u & 0x0f) << 3) + BIAS) << exponent) - BIAS;
  return u & 0x80 && magnitude ? -magnitude : magnitude;
}

const DECODE = Int16Array.from({ length: 256 }, (_, code) => muLawDecode(code));

/** G.711 μ-law: one 16-bit sample to a code. */
export function muLawEncode(sample: number): number {
  let s = Math.max(-32768, Math.min(32767, Math.round(sample)));
  const sign = s < 0 ? 0x80 : 0;
  if (sign) s = -s;
  if (s > CLIP) s = CLIP;
  s += BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (s & mask) === 0 && exponent > 0; mask >>= 1)
    exponent--;
  const mantissa = (s >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

/**
 * 16 kHz to 8 kHz: every other sample, smoothed with its neighbours (1-2-1, a low-pass centred on
 * the sample kept, so nothing is delayed).
 */
export function downsample16to8(samples: Int16Array): Int16Array {
  const out = new Int16Array(samples.length >> 1);
  for (let i = 0; i < out.length; i++) {
    const here = samples[2 * i] ?? 0;
    const before = samples[2 * i - 1] ?? here;
    const after = samples[2 * i + 1] ?? here;
    out[i] = (before + 2 * here + after) >> 2;
  }
  return out;
}

/** 8 kHz to 16 kHz: each sample, then the point halfway to the next. */
export function upsample8to16(samples: Int16Array): Int16Array {
  const out = new Int16Array(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const here = samples[i] ?? 0;
    const next = samples[i + 1] ?? here;
    out[2 * i] = here;
    out[2 * i + 1] = (here + next) >> 1;
  }
  return out;
}

function readL16(bytes: Uint8Array): Int16Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Int16Array(bytes.byteLength >> 1);
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(2 * i, true);
  return out;
}

function writeL16(samples: Int16Array): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < samples.length; i++)
    view.setInt16(2 * i, samples[i] ?? 0, true);
  return out;
}

/** The rate in an `audio/l16;rate=…` content type: 8000 or 16000, else null. */
export function rateOf(contentType: unknown): 8000 | 16000 | null {
  const match = /^audio\/l16;\s*rate=(\d+)$/i.exec(String(contentType ?? ""));
  if (match?.[1] === "8000") return 8000;
  if (match?.[1] === "16000") return 16000;
  return null;
}

/** Bytes of one 20 ms frame of 16-bit PCM at the rate. */
export const frameBytes = (rate: 8000 | 16000) => (rate / 50) * 2;

/** A Vonage frame (16-bit PCM at `rate`) as the install's payload: base64 μ-law at 8 kHz. */
export function l16ToDeskPayload(
  frame: Uint8Array,
  rate: 8000 | 16000,
): string {
  const pcm = readL16(frame);
  const low = rate === 16000 ? downsample16to8(pcm) : pcm;
  let text = "";
  for (const sample of low) text += String.fromCharCode(muLawEncode(sample));
  return btoa(text);
}

/** The install's payload (base64 μ-law at 8 kHz) as 16-bit PCM at `rate`; empty if not base64. */
export function deskPayloadToL16(
  payload: string,
  rate: 8000 | 16000,
): Uint8Array {
  let raw: string;
  try {
    raw = atob(payload);
  } catch {
    return new Uint8Array();
  }
  const pcm = new Int16Array(raw.length);
  for (let i = 0; i < raw.length; i++)
    pcm[i] = DECODE[raw.charCodeAt(i) & 0xff] ?? 0;
  return writeL16(rate === 16000 ? upsample8to16(pcm) : pcm);
}

/** Whole frames of `size` bytes from what was carried plus the new bytes; the rest is carried. */
export function splitFrames(
  bytes: Uint8Array,
  carry: Uint8Array,
  size: number,
): { frames: Uint8Array[]; carry: Uint8Array } {
  const all = new Uint8Array(carry.length + bytes.length);
  all.set(carry);
  all.set(bytes, carry.length);
  const frames: Uint8Array[] = [];
  let at = 0;
  for (; at + size <= all.length; at += size)
    frames.push(all.slice(at, at + size));
  return { frames, carry: all.slice(at) };
}
