/**
 * Personal details masked out of what "Train your agents" sends to BlackArk, on the customer's own
 * computer and before the person reads what will be sent.
 *
 * IT FINDS PATTERNS, NOT PEOPLE. Numbers, addresses, keys and codes with a shape are replaced by a
 * label. A name, or what somebody is told about their health, has no shape and stays. The screen says
 * so, and chat history goes only when the person ticks it.
 *
 * Order matters: what is longest or most particular first, so a card number is not half a phone number.
 */

const digits = (text: string) => text.replace(/\D/g, "");

/** The card networks' own check digit, so an order number is not called a card. */
function luhn(text: string): boolean {
  let sum = 0;
  const all = digits(text);
  for (let i = 0; i < all.length; i++) {
    let digit = Number(all[all.length - 1 - i]);
    if (i % 2 === 1) digit = digit * 2 > 9 ? digit * 2 - 9 : digit * 2;
    sum += digit;
  }
  return sum % 10 === 0;
}

/** A Greek AMKA: 11 digits that begin with a date of birth, DDMMYY. */
function amka(text: string): boolean {
  const all = digits(text);
  const day = Number(all.slice(0, 2));
  const month = Number(all.slice(2, 4));
  return (
    all.length === 11 && day >= 1 && day <= 31 && month >= 1 && month <= 12
  );
}

type Rule = [RegExp, string | ((match: string) => string)];

const RULES: Rule[] = [
  // Keys and codes, by their shape or by the word before them.
  [/-----BEGIN [A-Z ]+-----[\s\S]*?(-----END [A-Z ]+-----|$)/g, "[key]"],
  [/\bARK1-[A-Za-z0-9_.-]+/g, "[key]"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]*)?/g, "[key]"],
  [
    /\b(?:sk|pk|rk|whsec|ghp|gho|github_pat|xox[abpr]|AKIA|AIza)[-_A-Za-z0-9]{12,}/g,
    "[key]",
  ],
  [
    /(password|passcode|passwd|secret|api[ _-]?key|token|pin|otp|κωδικ[όο]ς(?: πρόσβασης)?|συνθηματικό)(\s*(?:[:=]|is|είναι)\s*)(\S+)/gi,
    (match) =>
      match.replace(
        /(\s*(?:[:=]|is|είναι)\s*)(\S+)$/i,
        (_all, between) => `${between}[key]`,
      ),
  ],
  // A web address keeps where it went, never what followed.
  [
    /\b(https?|wss?):\/\/(?:[^/\s?#@]*@)?([^/\s?#:]+)[^\s]*/gi,
    (match) =>
      match.replace(
        /^(https?|wss?):\/\/(?:[^/\s?#@]*@)?([^/\s?#:]+)[^\s]*$/i,
        "$1://$2/[link]",
      ),
  ],
  [/[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/gu, "[email]"],
  [
    /\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){3,7}(?:[ -]?[A-Z0-9]{1,4})?\b/g,
    "[iban]",
  ],
  // Dates and times are not phone numbers, so a phone needs a plus, a leading 0 or 00, or 9+ digits.
  [/(?<![\d/.:-])(?:\+|00)\d(?:[ ().-]{0,2}\d){7,14}(?!\d)/g, "[phone]"],
  [
    /(?<![\d.])\d(?:[ -]?\d){12,18}(?![\d])/g,
    (match) => (luhn(match) ? "[card]" : "[number]"),
  ],
  [/(?<!\d)\d{11}(?!\d)/g, (match) => (amka(match) ? "[amka]" : "[number]")],
  [
    /((?:Α\.?Φ\.?Μ\.?|AFM|VAT(?: number| no\.?)?|TIN)\s*[:#]?\s*)(?:[A-Z]{2} ?)?\d{8,12}/giu,
    (match) => match.replace(/(?:[A-Z]{2} ?)?\d{8,12}$/i, "[tax number]"),
  ],
  [/(?<![\d/.:-])\(?0\d(?:[ ().-]{0,2}\d){7,11}(?!\d)/g, "[phone]"],
  [/(?<![\d/.:,-])[2-9]\d(?:[ -]?\d){7,9}(?![\d/:])/g, "[phone]"],
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[ip]"],
];

/** The text with every detail that has a shape replaced by its label. */
export function maskText(text: string): string {
  let out = text;
  for (const [pattern, replacement] of RULES)
    out =
      typeof replacement === "string"
        ? out.replace(pattern, replacement)
        : out.replace(pattern, (match) => replacement(match));
  return out;
}

/** How many details were masked, by label: said on the screen, so the person knows it worked. */
export function maskCounts(masked: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [label] of masked.matchAll(
    /\[(?:key|link|email|iban|card|number|amka|tax number|phone|ip)\]/g,
  ))
    counts[label] = (counts[label] ?? 0) + 1;
  return counts;
}
