/**
 * What PHP did for blackark.uk's check-in, done the same way here, so the Worker answers byte for byte
 * as the PHP did (infra/blackark-checkin): json_encode's escaping, http_build_query's encoding (the
 * form Stripe receives), gmdate's two formats, htmlspecialchars, and string lengths in bytes.
 */

export type Json =
  | null
  | boolean
  | number
  | string
  | Json[]
  | { [key: string]: Json };
/** A decoded JSON body, as PHP's json_decode($raw, true) gives it: an object or a list. */
export type Row = Record<string, unknown>;

const encoder = new TextEncoder();

/** PHP's strlen: the length in bytes of the UTF-8 text. */
export function byteLength(text: string): number {
  return encoder.encode(text).length;
}

/** PHP's mb_strlen: the length in characters. */
export function charLength(text: string): number {
  return Array.from(text).length;
}

/** The first `chars` characters (preg_match('/^.{0,n}/su')). */
export function cutChars(text: string, chars: number): string {
  return Array.from(text).slice(0, chars).join("");
}

/** PHP's trim: spaces, tabs, new lines, NUL and vertical tab only. */
export function phpTrim(text: string): string {
  const blank = new Set([" ", "\t", "\n", "\r", "\0", "\v"]);
  let start = 0;
  let end = text.length;
  while (start < end && blank.has(text[start] as string)) start++;
  while (end > start && blank.has(text[end - 1] as string)) end--;
  return text.slice(start, end);
}

export type JsonFlags = {
  /** JSON_UNESCAPED_SLASHES */
  slashes?: boolean;
  /** JSON_UNESCAPED_UNICODE */
  unicode?: boolean;
  /** JSON_UNESCAPED_LINE_TERMINATORS */
  lineTerminators?: boolean;
};

/** PHP's json_encode with the given flags (none: slashes and every non-ASCII character escaped). */
export function phpJson(value: unknown, flags: JsonFlags = {}): string {
  let text = JSON.stringify(value) ?? "null";
  if (!flags.slashes) text = text.replace(/\//g, "\\/");
  if (!flags.unicode) {
    text = text.replace(
      /[\u0080-\uffff]/g,
      (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
  } else if (!flags.lineTerminators) {
    text = text.replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  }
  return text;
}

/** JSON.parse that answers null for anything that is not JSON, as json_decode does. */
export function jsonDecode(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** PHP's is_array on a decoded body: an object or a list. */
export function isArray(value: unknown): value is Row {
  return typeof value === "object" && value !== null;
}

/** `$value['key'] ?? null` on something that may not be an array. */
export function field(
  value: unknown,
  ...path: Array<string | number>
): unknown {
  let at: unknown = value;
  for (const key of path) {
    if (!isArray(at)) return undefined;
    at = (at as Record<string, unknown>)[String(key)];
  }
  return at;
}

/** PHP's is_int on a decoded JSON value. */
export function isInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

/** PHP's (string) cast of a scalar, as the PHP used it on decoded values. */
export function str(value: unknown): string {
  if (value === null || value === undefined || value === false) return "";
  if (value === true) return "1";
  if (typeof value === "number" || typeof value === "string")
    return String(value);
  return "Array";
}

/** PHP's (int) cast. */
export function int(value: unknown): number {
  if (typeof value === "number")
    return Number.isFinite(value) ? Math.trunc(value) : 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") {
    const match = /^\s*[+-]?\d+/.exec(value);
    return match ? Number.parseInt(match[0], 10) : 0;
  }
  return 0;
}

/** PHP's urlencode: spaces as "+", everything but letters, digits and -_. percent-encoded. */
export function urlencode(text: string): string {
  return encodeURIComponent(text)
    .replace(
      /[!'()*~]/g,
      (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
    )
    .replace(/%20/g, "+");
}

/** PHP's rawurlencode: RFC 3986, "~" left as it is. */
export function rawurlencode(text: string): string {
  return encodeURIComponent(text).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export type Form = { [key: string]: FormValue };
export type FormValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | FormValue[]
  | Form;

/** PHP's http_build_query($form, '', '&'): nested keys as a[b][0], nulls left out, true as 1. */
export function httpBuildQuery(form: Form): string {
  const parts: string[] = [];
  const walk = (prefix: string, value: FormValue) => {
    if (value === null || value === undefined) return;
    if (typeof value === "object") {
      const entries = Array.isArray(value)
        ? value.map((one, index) => [String(index), one] as const)
        : Object.entries(value);
      for (const [key, one] of entries) walk(`${prefix}[${key}]`, one);
      return;
    }
    const scalar = value === true ? "1" : value === false ? "0" : String(value);
    parts.push(`${urlencode(prefix)}=${urlencode(scalar)}`);
  };
  for (const [key, value] of Object.entries(form)) {
    if (value === null || value === undefined) continue;
    if (typeof value === "object") {
      const entries = Array.isArray(value)
        ? value.map((one, index) => [String(index), one] as const)
        : Object.entries(value);
      for (const [inner, one] of entries) walk(`${key}[${inner}]`, one);
    } else {
      walk(key, value);
    }
  }
  return parts.join("&");
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

function ymdhis(at: number): string {
  const d = new Date(at * 1000);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/** gmdate('Y-m-d\TH:i:s\Z', $at) */
export function isoZ(at: number): string {
  return `${ymdhis(at)}Z`;
}

/** gmdate('c', $at) */
export function isoC(at: number): string {
  return `${ymdhis(at)}+00:00`;
}

/** PHP's strtotime for the dates these endpoints are sent: Unix seconds, or null. */
export function strtotime(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return null;
  const at = Date.parse(trimmed);
  return Number.isNaN(at) ? null : Math.floor(at / 1000);
}

/** PHP's htmlspecialchars($text, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'). */
export function h(text: unknown): string {
  return str(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

const EMAIL =
  /^(?!\.)(?!.*\.\.)[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}(?<!\.)@(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.(?![0-9]+$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

/** filter_var($text, FILTER_VALIDATE_EMAIL) for the addresses customers give. */
export function isEmail(value: unknown): value is string {
  return typeof value === "string" && value.length <= 320 && EMAIL.test(value);
}

/** Whether a value is one of a list (PHP's in_array with strict comparison). */
export function oneOf<T>(value: unknown, list: readonly T[]): value is T {
  return list.includes(value as T);
}

export const CUSTOMER_ID = /^[a-z0-9][a-z0-9-]{1,63}$/;
export const INSTALL_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
