/**
 * POST /checkin/trial/ (trial/index.php): the self-serve trial. "start" always answers 202 for a
 * well-formed request; the email says whether a 6-digit code was sent or a trial was already used.
 * "confirm" with the right code signs (through blackark-signer) a 7-day Ark Team trial for a new
 * customer id. One per email, computer and company domain. Pending codes are kept only as a keyed
 * hash (`trial_code_secret`), for a day.
 */

import { hashEquals, hex, hmacHex, randomBytes } from "../crypto";
import {
  bodyText,
  type Ctx,
  JSON_HEADERS,
  jsonOrEmpty,
  NO_INDEX,
} from "../ctx";
import { requestAllowed, selfservePublic, signSelfserveTrial } from "../lib";
import { NOT_SENT, sendMail, twoLanguages } from "../mail";
import {
  INSTALL_ID,
  isArray,
  isEmail,
  isoC,
  jsonDecode,
  phpTrim,
  type Row,
  str,
  strtotime,
} from "../php";

const HEADERS = { ...JSON_HEADERS, ...NO_INDEX };
const CODE_SECONDS = 900;
const CODE_TRIES = 5;
const RESEND_SECONDS = 60;
const CODES_PER_DAY = 5;
const KEEP_DAYS = 730;
const FREE_MAIL = [
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "hotmail.gr",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.gr",
  "ymail.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "gmx.com",
  "gmx.de",
  "gmx.net",
  "mail.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "zoho.com",
  "yandex.com",
  "yandex.ru",
  "otenet.gr",
  "hol.gr",
  "windowslive.com",
  "tutanota.com",
  "web.de",
  "freemail.gr",
  "in.gr",
  "forthnet.gr",
  "forthnetgroup.gr",
  "cosmotemail.gr",
  "vodafone.gr",
  "yahoo.co.uk",
  "hotmail.co.uk",
  "live.co.uk",
  "outlook.co.uk",
  "btinternet.com",
  "sky.com",
  "yahoo.de",
  "yahoo.fr",
  "yahoo.it",
  "yahoo.es",
  "hotmail.fr",
  "hotmail.it",
  "hotmail.de",
  "libero.it",
  "orange.fr",
  "free.fr",
  "t-online.de",
  "mail.ru",
  "qq.com",
  "163.com",
  "fastmail.com",
  "hey.com",
  "duck.com",
  "mailbox.org",
  "posteo.de",
  "skynet.be",
  "telenet.be",
  "cyta.com.cy",
];
const GREEK: Array<[string, string]> = [
  ["ου", "ou"],
  ["ού", "ou"],
  ["α", "a"],
  ["ά", "a"],
  ["β", "v"],
  ["γ", "g"],
  ["δ", "d"],
  ["ε", "e"],
  ["έ", "e"],
  ["ζ", "z"],
  ["η", "i"],
  ["ή", "i"],
  ["θ", "th"],
  ["ι", "i"],
  ["ί", "i"],
  ["ϊ", "i"],
  ["ΐ", "i"],
  ["κ", "k"],
  ["λ", "l"],
  ["μ", "m"],
  ["ν", "n"],
  ["ξ", "x"],
  ["ο", "o"],
  ["ό", "o"],
  ["π", "p"],
  ["ρ", "r"],
  ["σ", "s"],
  ["ς", "s"],
  ["τ", "t"],
  ["υ", "y"],
  ["ύ", "y"],
  ["ϋ", "y"],
  ["ΰ", "y"],
  ["φ", "f"],
  ["χ", "ch"],
  ["ψ", "ps"],
  ["ω", "o"],
  ["ώ", "o"],
];

const reply = (status: number, body: Row = {}) =>
  jsonOrEmpty(status, body, HEADERS);

/** The address as the one-trial rule compares it: without a +tag, and without dots for Gmail. */
export function trialEmailKey(email: string): string {
  const at = email.indexOf("@");
  let local = email.slice(0, at).split("+")[0] as string;
  let domain = email.slice(at + 1);
  if (domain === "gmail.com" || domain === "googlemail.com") {
    local = local.replace(/\./g, "");
    domain = "gmail.com";
  }
  return `${local}@${domain}`;
}

function trialText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the PHP turned control characters into spaces.
  const clean = phpTrim(value.replace(/[\x00-\x1F\x7F]+/gu, " "));
  return clean === "" || Array.from(clean).length > max ? null : clean;
}

/** strtr with the longest match first, as PHP's strtr with an array does. */
function strtrGreek(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; ) {
    const hit = GREEK.filter(([from]) => text.startsWith(from, i)).sort(
      (a, b) => b[0].length - a[0].length,
    )[0];
    if (hit) {
      out += hit[1];
      i += hit[0].length;
    } else {
      out += text[i];
      i += 1;
    }
  }
  return out;
}

/** A customer id from the company's name, e.g. "wine24-k3f9", not yet taken. */
export async function trialCustomerId(
  ctx: Ctx,
  company: string,
): Promise<string> {
  const latin = strtrGreek(company.toLowerCase());
  const ascii = latin
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  let slug = ascii.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  slug = (slug !== "" ? slug : "company").slice(0, 40);
  if (!/^[a-z0-9]/.test(slug)) slug = `c${slug}`;
  for (let i = 0; i < 20; i++) {
    const suffix = BigInt(`0x${hex(randomBytes(4))}`)
      .toString(36)
      .slice(0, 5);
    const id = `${slug.replace(/-+$/, "")}-${suffix}`;
    const taken = await ctx.db.value(
      "SELECT 1 FROM selfserve_trials WHERE customer_id = ? UNION SELECT 1 FROM licenses WHERE customer_id = ? UNION SELECT 1 FROM installs WHERE customer_id = ?",
      id,
      id,
      id,
    );
    if (!taken) return id;
  }
  return `c-${hex(randomBytes(6))}`;
}

export async function trial(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST")
    return jsonOrEmpty(405, {}, { ...HEADERS, Allow: "POST" });
  const raw = await bodyText(request, 16384);
  const body = raw === null ? null : jsonDecode(raw);
  if (!isArray(body)) return reply(400);
  const install = str(body.installId ?? "");
  if (!INSTALL_ID.test(install))
    return reply(400, { error: "Not an ArkAgent install." });
  const email = phpTrim(str(body.email ?? "")).toLowerCase();
  if (new TextEncoder().encode(email).length > 200 || !isEmail(email)) {
    return reply(400, { error: "Write a valid email address.", code: "email" });
  }
  const emailKey = trialEmailKey(email);
  const domain = emailKey.slice(emailKey.lastIndexOf("@") + 1);
  const company = FREE_MAIL.includes(domain) ? null : domain;
  const codeSecret = ctx.text("trial_code_secret");
  if (selfservePublic(ctx) === null || codeSecret.length < 32) {
    return reply(503, {
      error: "Free trials cannot be started here yet. Contact BlackArk.",
    });
  }
  const db = ctx.db;
  const at = ctx.time();
  await db.run(
    "DELETE FROM selfserve_trials WHERE until < ?",
    at - KEEP_DAYS * 86400,
  );
  await db.run("DELETE FROM selfserve_pending WHERE day_from < ?", at - 86400);

  const mine = () =>
    db.first<Row>(
      "SELECT * FROM selfserve_trials WHERE email_key = ? AND install_id = ? AND until > ?",
      emailKey,
      install,
      ctx.time(),
    );
  const used = async () =>
    Boolean(
      company !== null
        ? await db.value(
            "SELECT 1 FROM selfserve_trials WHERE email_key = ? OR install_id = ? OR domain = ? LIMIT 1",
            emailKey,
            install,
            company,
          )
        : await db.value(
            "SELECT 1 FROM selfserve_trials WHERE email_key = ? OR install_id = ? LIMIT 1",
            emailKey,
            install,
          ),
    );
  const codeHash = (code: string) => hmacHex(codeSecret, `${emailKey}|${code}`);
  const greek = (body.language ?? "el") !== "en";
  const action = str(body.action ?? "");

  if (action === "start") {
    if (!(await requestAllowed(ctx, "trial_start", install, 5, 20))) {
      return reply(429, {
        error: "Too many tries. Wait an hour and try again.",
      });
    }
    const name = trialText(body.name ?? null, 100);
    const companyName = trialText(body.company ?? null, 120);
    if (name === null || companyName === null)
      return reply(400, {
        error: "Write your name and your company.",
        code: "name",
      });
    const pending = await db.first<Row>(
      "SELECT * FROM selfserve_pending WHERE email_key = ?",
      emailKey,
    );
    if (pending && at - Number(pending.sent_at) < RESEND_SECONDS) {
      return reply(429, {
        error: "A code was just sent. Wait a minute before asking for another.",
      });
    }
    if (pending && Number(pending.codes) >= CODES_PER_DAY) {
      return reply(429, {
        error: "Too many codes for this address today. Try again tomorrow.",
      });
    }
    /**
     * An email that was not sent takes nothing from the person: the last code sent works again, and
     * neither the day's codes nor the minute between two count it. Wrong codes typed stay counted.
     */
    const notSent = async (hash: string) => {
      await db.run(
        `UPDATE selfserve_pending SET install_id = ?, name = ?, company = ?, code_hash = ?, sent_at = ?, codes = codes - 1
          WHERE email_key = ? AND sent_at = ? AND code_hash = ?`,
        str(pending?.install_id ?? install),
        str(pending?.name ?? name),
        str(pending?.company ?? companyName),
        str(pending?.code_hash ?? "-"),
        Number(pending?.sent_at ?? 0),
        emailKey,
        at,
        hash,
      );
      return reply(502, { error: NOT_SENT });
    };
    /** The code asked for now. A new one keeps the day's wrong tries. */
    const keep = (hash: string) =>
      db.run(
        `INSERT INTO selfserve_pending (email_key, install_id, name, company, code_hash, sent_at, tries, codes, day_from)
         VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?)
         ON CONFLICT(email_key) DO UPDATE SET install_id = excluded.install_id, name = excluded.name, company = excluded.company,
           code_hash = excluded.code_hash, sent_at = excluded.sent_at, codes = codes + 1`,
        emailKey,
        install,
        name,
        companyName,
        hash,
        at,
        at,
      );
    if ((await used()) && !(await mine())) {
      // Kept as a code would be, one that nobody has and no 6 digits match: what is typed next is
      // answered as for anybody else.
      const hash = await codeHash(hex(randomBytes(16)));
      await keep(hash);
      const [subject, text] = twoLanguages(
        [
          "Your ArkAgent trial",
          "You asked for a free ArkAgent trial, but a trial was already used with this email, on this computer, or for your company. To continue, buy a licence in ArkAgent or contact BlackArk.",
        ],
        [
          "Δοκιμή ArkAgent",
          "Ζητήσατε δωρεάν δοκιμή ArkAgent, αλλά έχει ήδη χρησιμοποιηθεί δοκιμή με αυτό το email, σε αυτόν τον υπολογιστή ή για την εταιρεία σας. Για να συνεχίσετε, αγοράστε άδεια μέσα από το ArkAgent ή επικοινωνήστε με την BlackArk.",
        ],
        greek ? "el" : "en",
      );
      const told = await sendMail(
        ctx,
        email,
        subject,
        text,
        greek ? "el" : "en",
        `trial-${install}`,
        { trial: true },
      );
      return told ? reply(202, { sent: true }) : notSent(hash);
    }
    const draw = crypto.getRandomValues(new Uint32Array(1))[0] as number;
    const code = String(draw % 1000000).padStart(6, "0");
    const hash = await codeHash(code);
    await keep(hash);
    const [subject, text] = twoLanguages(
      [
        "Your ArkAgent trial code",
        `Your ArkAgent free trial code is: ${code}\n\n` +
          "Type it into ArkAgent within 15 minutes. If you did not ask for a trial, ignore this email.",
      ],
      [
        "Ο κωδικός δοκιμής ArkAgent",
        `Ο κωδικός σας για τη δωρεάν δοκιμή ArkAgent είναι: ${code}\n\n` +
          "Πληκτρολογήστε τον στο ArkAgent μέσα σε 15 λεπτά. Αν δεν ζητήσατε δοκιμή, αγνοήστε αυτό το μήνυμα.",
      ],
      greek ? "el" : "en",
    );
    const sent = await sendMail(
      ctx,
      email,
      subject,
      text,
      greek ? "el" : "en",
      `trial-${install}`,
      { code: true, trial: true },
    );
    return sent ? reply(202, { sent: true }) : notSent(hash);
  }

  if (action === "confirm") {
    if (!(await requestAllowed(ctx, "trial_confirm", install, 20, 60))) {
      return reply(429, {
        error: "Too many tries. Wait an hour and try again.",
      });
    }
    const typed = str(body.code ?? "").replace(/\D+/g, "");
    const row = await db.first<Row>(
      "SELECT * FROM selfserve_pending WHERE email_key = ? AND install_id = ?",
      emailKey,
      install,
    );
    if (
      !row ||
      at - Number(row.sent_at) > CODE_SECONDS ||
      row.code_hash === "-"
    ) {
      return reply(400, {
        error: "This code has run out. Ask for a new one.",
        code: "expired",
      });
    }
    // The try is taken before the code is looked at, so many at once are still five.
    const attempt = await db.run(
      "UPDATE selfserve_pending SET tries = tries + 1 WHERE email_key = ? AND tries < ?",
      emailKey,
      CODE_TRIES,
    );
    if (attempt.changes === 0)
      return reply(400, {
        error: "Too many wrong codes. Try again tomorrow.",
        code: "expired",
      });
    if (
      typed.length !== 6 ||
      !hashEquals(str(row.code_hash), await codeHash(typed))
    ) {
      return reply(400, {
        error: "That code is not right. Check the email and try again.",
        code: "wrong",
      });
    }
    // The right code is no wrong try.
    await db.run(
      "UPDATE selfserve_pending SET code_hash = '-', tries = tries - 1 WHERE email_key = ?",
      emailKey,
    );
    const again = await mine();
    if (again) {
      return reply(200, {
        code: again.code,
        customerId: again.customer_id,
        until: isoC(Number(again.until)),
      });
    }
    if (await used()) {
      return reply(409, {
        error:
          "A free trial was already used with this email, on this computer, or for this company. To continue, buy a licence or contact BlackArk.",
        code: "trial_used",
      });
    }
    const customer = await trialCustomerId(ctx, str(row.company));
    const signed = await signSelfserveTrial(ctx, customer);
    if (signed === null)
      return reply(503, {
        error: "Free trials cannot be started here yet. Contact BlackArk.",
      });
    await db.run(
      "INSERT INTO selfserve_trials (email_key, email, install_id, domain, customer_id, name, company, code, issued_at, until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      emailKey,
      email,
      install,
      company,
      customer,
      str(row.name),
      str(row.company),
      signed.code,
      ctx.time(),
      strtotime(signed.until) ?? 0,
    );
    return reply(200, {
      code: signed.code,
      customerId: customer,
      until: signed.until,
    });
  }
  return reply(400, { error: "Not a trial request." });
}
