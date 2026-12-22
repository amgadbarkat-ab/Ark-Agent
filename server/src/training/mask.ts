/**
 * Personal details masked out of what "Train your agents" sends to BlackArk, on the customer's own
 * computer and before the person reads what will be sent.
 *
 * IT FINDS PATTERNS, NOT PEOPLE. Numbers, addresses, keys and codes with a shape are replaced by a
 * label. A name, or what somebody is told about their health, has no shape and stays. The screen says
 * so, and chat history goes only when the person ticks it. When in doubt it masks: an order number
 * lost to training costs less than a phone number sent.
 *
 * IT MUST STAY QUICK ON ANY TEXT, since it runs in the server everybody here uses. Every pattern below
 * has a longest length, and an unbroken run of LONG_RUN characters is replaced whole first, so no
 * pattern ever looks far ahead from every position.
 *
 * Order matters: what is longest or most particular first, so a card number is not half a phone number.
 */

const LONG_RUN = 300;
const digits = (text: string) => text.replace(/\D/g, "");

/** The card networks' own check digit, so an order number is not called a card. */
function luhn(all: string): boolean {
  let sum = 0;
  for (let i = 0; i < all.length; i++) {
    let digit = Number(all[all.length - 1 - i]);
    if (i % 2 === 1) digit = digit * 2 > 9 ? digit * 2 - 9 : digit * 2;
    sum += digit;
  }
  return sum % 10 === 0;
}

/** A Greek AMKA: 11 digits that begin with a date of birth, DDMMYY. */
function amka(all: string): boolean {
  const day = Number(all.slice(0, 2));
  const month = Number(all.slice(2, 4));
  return (
    all.length === 11 && day >= 1 && day <= 31 && month >= 1 && month <= 12
  );
}

/** A Greek tax number's own check digit. */
function afm(all: string): boolean {
  if (all.length !== 9 || /^0+$/.test(all)) return false;
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += Number(all[i]) * 2 ** (8 - i);
  return (sum % 11) % 10 === Number(all[8]);
}

/** Whether an IBAN's check digits hold (ISO 13616). */
function ibanHolds(compact: string): boolean {
  const moved = compact.slice(4) + compact.slice(0, 4);
  let rest = 0;
  for (const letter of moved)
    for (const digit of String(Number.parseInt(letter, 36)))
      rest = (rest * 10 + Number(digit)) % 97;
  return rest === 1;
}

/** Letters may follow an IBAN, so the shortest start of the match that is one is what goes. */
function iban(match: string): string {
  let compact = "";
  for (let i = 0; i < match.length; i++) {
    if (!/[A-Za-z0-9]/.test(match[i] as string)) continue;
    compact += match[i];
    if (compact.length >= 15 && ibanHolds(compact))
      return `[iban]${match.slice(i + 1)}`;
  }
  return match;
}

/** A run of digits with ordinary separators, named by how many there are and how it begins. */
function number(match: string): string {
  const all = digits(match);
  if (all.length < 9) return /^(?:\+|00)/.test(match) ? "[phone]" : match;
  if (all.length >= 13 && all.length <= 19 && luhn(all)) return "[card]";
  if (/^(?:\(|\+|00)/.test(match) && all.length <= 17) return "[phone]";
  if (all.length === 11 && amka(all)) return "[amka]";
  if (all.length === 9 && afm(all)) return "[tax number]";
  return all.length <= 11 && /^[02-9]/.test(all) ? "[phone]" : "[number]";
}

/** Something no person types: long, and letters and digits mixed. */
function random(match: string): string {
  const figures = digits(match).length;
  const letters = match.replace(/[^A-Za-z]/g, "").length;
  const mixed = /[a-z]/.test(match) && /[A-Z]/.test(match);
  // A path has slashes too, but not both cases and figures over so many characters.
  if (match.includes("/"))
    return mixed && figures > 0 && match.length >= 30 ? "[key]" : match;
  if (figures < 3 || letters < 3) return match;
  return match.length >= 24 || mixed ? "[key]" : match;
}

const AMOUNT = /^\d{1,3}(?:[.,]\d{3})+[.,]\d{1,2}$/;

/** The whole of it a day that exists, in this century or the last, and nothing else. */
function isDate(match: string): boolean {
  const parts = match.split(/[/.-]/);
  if (parts.length !== 3 || !/^[\d/.-]+$/.test(match)) return false;
  const [day, month, year] = (
    parts[0]?.length === 4 ? [parts[2], parts[1], parts[0]] : parts
  ).map(Number) as [number, number, number];
  return (
    day >= 1 &&
    month >= 1 &&
    // Written the American way too.
    ((day <= 31 && month <= 12) || (day <= 12 && month <= 31)) &&
    (year < 100 || (year >= 1900 && year < 2100))
  );
}

/** Dashes, spaces and invisible characters that come with text copied from a document or a page. */
const plain = (text: string) =>
  text
    .replace(
      /(?<=[\p{L}\p{N}])[\u00ad\u200b-\u200d\u2060\ufeff]+(?=[\p{L}\p{N}])/gu,
      "",
    )
    .replace(/(?<=[\d)])[\u2010-\u2015\u2212](?=[\d(])/g, "-")
    .replace(
      /(?<=[\d)+])[\u00a0\u2000-\u200a\u202f\u205f\u3000](?=[\d(])/g,
      " ",
    );

type Rule = [RegExp, string | ((...match: string[]) => string)];

/** Not inside a word, in any alphabet (`\b` knows only the Latin one). */
const START = "(?<![\\p{L}\\p{N}])";
const PASSWORD =
  "(?:pass(?:word|code|phrase|wd)?|pwd|passwd|secret|api[ _-]?key|private[ _-]?key|token|pin|otp|cvv|cvc|[a-z]{2,20}[_-]key|κωδικ(?:ός|ος|ό|ο|ού|ου|οί|οι|ούς|ους)|συνθηματικ(?:ό|ο|ού|ου|ά|α)|κλειδ(?:ί|ι|ιά|ια)(?!\\s+(?:είναι|ειναι)))" +
  // A product's, customer's or order's code, a postcode and a model's tokens are not secrets: a shop's
  // employee is trained on them.
  "(?!\\s+(?:(?:του |της |των )?(?:προϊ[όο]ν|προι[όο]ν|ε[ίι]δ(?:ους|ών)|πελ[άα]τ|παραγγελ|αποστολ|κρ[άα]τησ|περιοχ|χώρας)|limits?|counts?|budget|usage|window))";

const RULES: Rule[] = [
  // Keys in a block, then every address: a web page keeps where it is, never what followed.
  [
    /-----BEGIN [^\n-]{1,40}-----[\s\S]*?(?:-----END [^\n-]{1,40}-----|$)/g,
    "[key]",
  ],
  [
    /(?<![a-z0-9+.-])(https?|wss?):\/\/([^\s"'<>]+)/gi,
    (_all, scheme = "", rest = "") => {
      const host = (rest.split(/[/?#]/)[0] ?? "").split("@").pop() ?? "";
      return `${scheme}://${host.split(":")[0]}/[link]`;
    },
  ],
  [
    /(?<![a-z0-9+.-])(?!https?:|wss?:)[a-z][a-z0-9+.-]{1,20}:\/\/[^\s"'<>]+/gi,
    "[link]",
  ],
  // Nothing a person wrote is this long without a space. From here on every run is short.
  [new RegExp(`\\S{${LONG_RUN},}`, "g"), "[long text]"],
  [/(?<![A-Za-z])(bearer|basic)[ \t]{1,3}[\w.~+/=-]{8,}/gi, "$1 [key]"],
  [/(?<![\w-])(?:ARK1-|eyJ)[\w.-]{8,}/g, "[key]"],
  [
    /(?<![A-Za-z0-9])(?:(?:sk|pk|rk|whsec|github_pat|glpat|xox[abeprs]|GOCSPX|gh[oprsu]|hf|npm)[-_]|AKIA|ASIA|AIza|ya29\.)[\w.-]{10,}/g,
    "[key]",
  ],
  // The word, what it is about, then a colon, an equals sign or "is": the rest of that sentence goes.
  [
    new RegExp(
      `(${START}${PASSWORD}(?![\\p{L}\\p{N}])[^\\n:=]{0,40}?(?:["'”»]?[ \\t]{0,3}[:=]|[ \\t](?:is|are|είναι|ειναι)(?=[ \\t]))[ \\t]{0,3})(?:"[^"\\n]{1,200}"|'[^'\\n]{1,200}'|[^\\s](?:(?![.;,](?:\\s|$))[^\\n]){0,200})`,
      "giu",
    ),
    "$1[key]",
  ],
  [
    new RegExp(
      `(${START}(?:pin|otp|cvv|cvc|κωδικ(?:ός|ος|ό|ο))(?:[ \\t]{1,3}(?:my|no|number|μου|μας|σας|του|της))?[ \\t#.]{1,3})\\d{3,8}(?!\\d)`,
      "giu",
    ),
    "$1[key]",
  ],
  // The same with nothing between the word and it, on this line or the next: it has a figure in it.
  [
    new RegExp(
      `(${START}${PASSWORD}(?:[ \\t]{1,3}(?:μου|μας|σας))?[ \\t]{0,3}[ \\n])(?=[^\\s\\d]{0,40}\\d)[^\\s[]\\S{3,64}`,
      "giu",
    ),
    "$1[key]",
  ],
  [
    /((?<![A-Za-z])[a-z]{2,20}(?:Token|Key|Secret|Password)["']?[ \t]{0,3}[:=][ \t]{0,3})(?:"[^"\n]{1,200}"|[^\s"[]\S{3,200})/g,
    "$1[key]",
  ],
  [
    /[\p{L}\d._%+'-]{1,64}(?:@|[ \t]?[([](?:at|στο)[)\]][ \t]?)[\p{L}\d-]{1,63}(?:\.[\p{L}\d-]{1,63}){1,5}/giu,
    "[email]",
  ],
  // An IBAN with letters by its check digits; one of digits alone by its shape, checked or not.
  [
    /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?:[ .-]{0,2}\d){11,30}(?![A-Za-z0-9])/gi,
    "[iban]",
  ],
  [/(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?:[ .-]?[A-Z0-9]){11,30}/gi, iban],
  [/(?<![\w+/=~-])[\w+/=~-]{16,}/g, random],
  // A Greek identity card or a passport: one or two capitals and six or seven figures.
  [
    /(?<![\p{L}\p{N}])(?:[A-ZΑ-Ω]{1,2}[ .-]?|[a-zα-ω]{2})\d{6,7}(?![\p{L}\p{N}])/gu,
    "[id]",
  ],
  [
    /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.]*\d)/g,
    "[ip]",
  ],
  [/(?<![0-9a-f:])(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}(?![0-9a-f:])/gi, "[ip]"],
  // Cyprus's eight figures, which have no prefix of their own; and any short number said to be a phone.
  [/(?<![\d.,/-])(?:9[4-9]|2[2-6])[ -]?\d{6}(?![.,/-]?\d)/g, "[phone]"],
  [
    new RegExp(
      `(${START}(?:τηλ|κιν|φαξ|tel|phone|mob|cell|fax)\\p{L}{0,12}[^\\d\\n]{0,12}?)\\+?\\d(?:[ ().-]{0,2}\\d){5,7}(?![.,/-]?\\d)`,
      "giu",
    ),
    "$1[phone]",
  ],
  // Dates, hours and amounts are read first and stay; any other run of figures is judged by `number`. A
  // date is one only when nothing but another date is joined to it.
  [
    /(?<!\d)(?:\d{1,2}([/.-])\d{1,2}\1(?:\d{4}|\d{2})|\d{4}([/.-])\d{1,2}\2\d{1,2})(?!\d|[/.-]\d(?!\d?[/.-]\d{1,2}[/.-]))|(?<!\d)\d{1,3}(?:([.,])\d{3})(?:\3\d{3}){0,3}[.,]\d{1,2}(?!\d)|(?:\+|\()?\d(?:[ \t()./-]{0,3}\d){6,40}/g,
    (match) => (isDate(match) || AMOUNT.test(match) ? match : number(match)),
  ],
];

/** The text with every detail that has a shape replaced by its label. */
export function maskText(text: string): string {
  let out = plain(text);
  for (const [pattern, replacement] of RULES)
    out =
      typeof replacement === "string"
        ? out.replace(pattern, replacement)
        : out.replace(pattern, (...all) =>
            replacement(...(all as unknown as string[])),
          );
  return out;
}
