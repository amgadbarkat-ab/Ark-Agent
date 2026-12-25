/**
 * What the support assistant may see of a text in a case (assistant-cases.ts): never an email address,
 * the customer id, or a key, password or number that has a known shape. The shapes are those that
 * "Train your agents" masks before anything leaves a customer's computer. IT FINDS PATTERNS, NOT PEOPLE:
 * a name, or what somebody tells about themselves, stays.
 */
import { maskText } from "../../server/src/training/mask";
import { UNVERIFIED_CUSTOMER } from "./cases";

/** Characters that nobody sees: controls, zero-width and direction marks, tags, blank fillers. */
export const HIDDEN =
  /(?![\n\t])(?:[\p{Cc}\p{Cf}\p{Co}\p{Cs}\u2028\u2029\u115f\u1160\u17b4\u17b5\u2800\u3164\uffa0]|[\ufe00-\ufe0e]|\u034f|[\u{e0100}-\u{e01ef}])/gu;

/** An address written so that it does not look like one: "bob (at) shop.gr", "bob @ shop . gr", %40. */
const NAME = "[^\\s@<>()[\\]\"',;:]{1,64}";
const PART = "[\\p{L}\\p{M}\\p{N}-]{1,63}";
const said = (words: string) => `[([{<][ \\t]?(?:${words})[ \\t]?[)\\]}>]`;
const AT = `[ \\t]{0,3}(?:[@\uff20\ufe6b]|%(?:25)?40|&#(?:0{0,3}64|x0{0,3}40);|&commat;|${said("@|at|στο|παπάκι")})[ \\t]{0,3}`;
const DOT_SAID = `[ \\t]{0,2}(?:${said("\\.|dot|τελεία")}|[ \\t](?:dot|τελεία)[ \\t])[ \\t]{0,2}`;
const DOT = `(?:[.\uff0e\u3002]|[ \\t]{1,2}\\.[ \\t]{1,2}|${DOT_SAID})`;
/** Names of files, not of sites: "setup.exe", "log.txt". */
const FILE =
  "(?:exe|msi|dmg|pkg|pdf|docx?|xlsx?|pptx?|csv|txt|log|json|ini|xml|html?|js|png|jpe?g|gif|eml|ics)(?![\\p{L}\\p{N}/])";
/** How a site's name ends: letters, in Greek only .ελ and .ευ, so "κ.λπ." is none. */
const END = `(?!${FILE})(?:xn--[a-z0-9-]{2,59}|ελ|ευ|(?:(?!\\p{Script=Greek})[\\p{L}\\p{M}]){2,63})(?![\\p{L}\\p{M}\\p{N}])`;
const SITE = `(?:${PART}\\.){1,8}${END}`;
/** "bob at shop.gr" is an address, "look at shop.gr" is not: words that come before "at" by themselves. */
const NOT_A_NAME =
  "(?:(?:look|work|stop|fail|click|open|download|arriv|log|sign|host|order)(?:e?s|e?d|ing|ged|ped)?|arrive|in|up|on|out|off|here|there|it|its|is|are|was|were|be|been|am|me|us|you|them|him|her|that|this|these|those|which|what|one|page|site|website|web|shop|store|account|errors?|problems?|issues?|available|found|find|see|saw|seen|visit|checkout|try|tried|buy|bought|shown|online|and|or|but|not|also|only|still|again|files?|read|people|customers?)";
const WORD_STARTS = "(?<![^\\s<>()[\\]\"',;:])";
const MAIL_SITE =
  "(?:gmail|googlemail|yahoo|hotmail|outlook|live|msn|icloud|aol|gmx|proton|protonmail)";
const DISGUISED = new RegExp(
  [
    `${NAME}${AT}${PART}(?:${DOT}${PART}){1,8}`,
    `${NAME}[ \\t]{1,3}(?:at|στο)[ \\t]{1,3}${PART}(?:${DOT_SAID}${PART}){1,8}`,
    `${WORD_STARTS}(?!${NOT_A_NAME}[ \\t])${NAME}[ \\t]{1,3}at[ \\t]{1,3}${SITE}`,
    // In Greek any verb may stand there, so only a name that no word looks like, or a mail site.
    `${WORD_STARTS}(?=[^\\s]{0,63}[\\d._+])${NAME}[ \\t]{1,3}στο[ \\t]{1,3}${SITE}`,
    `${NAME}[ \\t]{1,3}στο[ \\t]{1,3}${MAIL_SITE}\\.${END}`,
  ].join("|"),
  "giu",
);

const TAG = /\[\s{0,3}customer\s{0,3}:[^\]\n]{0,100}\]/gi;

export function shownWords(text: string, customerId: string): string {
  const plain = text
    .replace(/\r\n?/g, "\n")
    .replace(HIDDEN, "")
    .replace(TAG, "[customer]");
  // "unverified" and "unmatched" are the board's own words, for a customer it does not know.
  const known = ![UNVERIFIED_CUSTOMER, "unmatched"].includes(customerId);
  const named = known
    ? plain.replace(
        // A customer id is letters, digits, "-" and "_" only (board.ts, `CUSTOMER_ID`).
        new RegExp(`(?<![A-Za-z0-9_-])${customerId}(?![A-Za-z0-9_-])`, "gi"),
        "[customer]",
      )
    : plain;
  return maskText(named).replace(DISGUISED, "[email]");
}

const DOT_IN_BRACKETS = new RegExp(
  `[ \\t]{0,2}${said("\\.|dot|τελεία")}[ \\t]{0,2}`,
  "giu",
);
const OUR_ADDRESS =
  /(?<![\p{L}\p{N}._%+@-])[a-z0-9._%+-]{1,64}@blackark\.uk(?![\p{L}\p{N}@_-]|\.[\p{L}\p{N}])/giu;
const OUR_LINK =
  /(?<![\p{L}\p{N}@:/\\._-])(?:https?:\/\/)?(?:[a-z0-9-]{1,63}\.){0,3}blackark\.uk(?![\p{L}\p{N}@%_-]|:\S|\.[\p{L}\p{N}])(?:[/?#][a-z0-9._~/?#=&%+-]{0,500})?/giu;
/** Kinds of link other than a site's, when something follows at once: "file:x", not "the file: x". */
const KINDS =
  "(?:s?ftps?|file|smb|data|tel|sms(?:to)?|mms|callto|facetime|sips?|skype|whatsapp|viber|tg|geo|zoom(?:mtg|us)|slack|msteams|steam|intent|magnet|webcals?|vbscript|view-source|ms-[a-z-]{1,30})";
/** What is left and still is, or may be made by a mail app into, a link or an address. */
const LINK = new RegExp(
  [
    "https?[ \\t]{0,2}:|://|www\\.|(?:mailto|javascript):",
    `(?<![\\p{L}\\p{N}])${KINDS}:(?=\\S)`,
    // A number to call or write to, also after a space.
    "(?<![\\p{L}\\p{N}])(?:tel|sms|callto):[ \\t]{1,3}[+(]?\\d{3}",
    // A server's share: \\server and //server.
    "(?<![\\p{L}\\p{N}:/\\\\])(?:\\\\\\\\|//)[\\p{L}\\p{N}?.[]",
    // A site by its number, with a path or a port.
    "(?<![\\p{N}.])\\d{1,3}(?:\\.\\d{1,3}){3}(?::\\d|[/?#\\\\])",
    "\\[[\\da-f.]{0,20}:[\\da-f:.]{1,45}\\][:/?#\\\\]",
    "[\\p{L}\\p{N}]@[\\p{L}\\p{N}]",
    `${PART}\\.${END}`,
    // The same in words: "shop dot com". Only the usual endings, so "the red dot comes back" is none.
    "[\\p{L}\\p{N}][ \\t]{1,3}(?:dot|τελεία)[ \\t]{1,3}(?:com|net|org|info|biz|io|co|app|dev|me|xyz|gr|eu|uk|cy|de|ελ|ευ)(?![\\p{L}\\p{N}])",
  ].join("|"),
  "iu",
);

/**
 * Whether a text of the assistant's holds no link and no email address but blackark.uk's. When in
 * doubt it says no: the assistant is told, and writes it another way.
 */
export function onlyOurLinks(text: string): boolean {
  const rest = text
    .normalize("NFKC")
    .replace(/\u3002/g, ".")
    .replace(DOT_IN_BRACKETS, ".")
    .replace(OUR_ADDRESS, " ")
    .replace(OUR_LINK, " ");
  return rest.search(LINK) < 0 && rest.search(DISGUISED) < 0;
}
