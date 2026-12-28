/**
 * POST /checkin/password/ (password/index.php): the email that carries a code to set a new password. The
 * customer's own ArkAgent makes the code and checks it; this only posts it, in BlackArk's words, for an
 * install with BlackArk's signature. "check" says whether this install may ask and codes can be sent
 * now; "send" sends. An email that was certainly not sent is answered 502.
 */
import { hmacHex } from "../crypto";
import { bodyText, type Ctx, JSON_HEADERS, json, NO_INDEX } from "../ctx";
import {
  installProofOk,
  PASSWORD_MAILS_KEPT_FOR_PAYING,
  PASSWORD_MAILS_PER_DAY,
  paidNow,
  requestAllowed,
} from "../lib";
import { mailReady, NOT_SENT, sendMail, twoLanguages } from "../mail";
import { INSTALL_ID, isArray, isEmail, jsonDecode, phpTrim } from "../php";
import { trialEmailKey } from "./trial";

const HEADERS = { ...JSON_HEADERS, ...NO_INDEX };
const MAX_BODY = 1048576;
/** From one customer, and from all of them together. */
const PER_EMAIL_PER_DAY = 8;
const PER_EMAIL_IN_ALL_PER_DAY = 20;
const PER_INSTALL_PER_DAY = 20;
const PER_CUSTOMER_PER_DAY = 40;
/** A trial, or a licence that ended. */
const PER_UNPAID_CUSTOMER_PER_DAY = 10;
const PER_INSTALL_PER_HOUR = 30;
const PER_ADDRESS_PER_HOUR = 60;

const reply = (status: number, body: Record<string, unknown>) =>
  json(status, body, HEADERS);

export async function password(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST")
    return json(405, { error: "POST only." }, { ...HEADERS, Allow: "POST" });
  const raw = await bodyText(request, MAX_BODY);
  const parsed = raw === null ? null : jsonDecode(raw);
  const body = isArray(parsed) ? parsed : {};
  const text = (key: string) =>
    typeof body[key] === "string" ? (body[key] as string) : "";
  const action = text("action");
  const customer = text("customerId");
  const install = text("installId");
  const email = phpTrim(text("email")).toLowerCase();
  const code = text("code");
  if (
    (action !== "check" && action !== "send") ||
    !/^[a-z0-9][a-z0-9-]{1,63}$/.test(customer) ||
    !INSTALL_ID.test(install) ||
    (action === "send" &&
      (new TextEncoder().encode(email).length > 254 ||
        !isEmail(email) ||
        !/^[0-9]{8}$/.test(code)))
  )
    return reply(400, { error: "Not a password request." });
  if (!(await installProofOk(ctx, body.proof ?? null, customer)))
    return reply(403, { error: "Not signed for this customer." });
  // Counted apart: a limit reached by sending must not show in the answer to a check.
  if (
    !(await requestAllowed(
      ctx,
      `password_${action}`,
      install,
      PER_INSTALL_PER_HOUR,
      PER_ADDRESS_PER_HOUR,
    ))
  )
    return reply(429, {
      error: "Too many tries. Wait an hour and try again.",
    });
  if (action === "check")
    return (await mailReady(ctx))
      ? reply(200, { ready: true })
      : reply(502, { error: NOT_SENT });

  const at = ctx.time();
  await ctx.db.run("DELETE FROM password_mails WHERE at < ?", at - 86400);
  const who = await hmacHex(ctx.limitKey(), `password|${trialEmailKey(email)}`);
  const [most, inAll] = (await paidNow(ctx, body.proof, customer))
    ? [PER_CUSTOMER_PER_DAY, PASSWORD_MAILS_PER_DAY]
    : [
        PER_UNPAID_CUSTOMER_PER_DAY,
        PASSWORD_MAILS_PER_DAY - PASSWORD_MAILS_KEPT_FOR_PAYING,
      ];
  // Counted and written in one statement: two requests at once cannot both be the last allowed.
  const taken = await ctx.db.run(
    `INSERT INTO password_mails (customer_id, install_id, email_hash, at) SELECT ?, ?, ?, ?
      WHERE (SELECT COUNT(*) FROM password_mails WHERE email_hash = ? AND customer_id = ?) < ${PER_EMAIL_PER_DAY}
        AND (SELECT COUNT(*) FROM password_mails WHERE email_hash = ?) < ${PER_EMAIL_IN_ALL_PER_DAY}
        AND (SELECT COUNT(*) FROM password_mails WHERE install_id = ?) < ${PER_INSTALL_PER_DAY}
        AND (SELECT COUNT(*) FROM password_mails WHERE customer_id = ?) < ${most}
        AND (SELECT COUNT(*) FROM password_mails) < ${inAll}`,
    customer,
    install,
    who,
    at,
    who,
    customer,
    who,
    install,
    customer,
  );
  if (taken.changes === 0)
    return reply(429, { error: "Too many codes today. Try again tomorrow." });
  const language = text("language") === "en" ? "en" : "el";
  const [subject, message] = twoLanguages(
    [
      "Your ArkAgent verification code",
      `Your verification code to set a new ArkAgent password is: ${code}\n\n` +
        "Type it into ArkAgent within 10 minutes. Do not give it to anybody: BlackArk will never ask you for it.\n\n" +
        "If you did not ask for a new password, ignore this email. Your password stays as it is.",
    ],
    [
      "Ο κωδικός επαλήθευσης ArkAgent",
      `Ο κωδικός επαλήθευσης για νέο κωδικό πρόσβασης στο ArkAgent είναι: ${code}\n\n` +
        "Πληκτρολογήστε τον στο ArkAgent μέσα σε 10 λεπτά. Μην τον δώσετε σε κανέναν: η BlackArk δεν θα σας τον ζητήσει ποτέ.\n\n" +
        "Αν δεν ζητήσατε νέο κωδικό πρόσβασης, αγνοήστε αυτό το μήνυμα. Ο κωδικός πρόσβασής σας δεν αλλάζει.",
    ],
    language,
  );
  const sent = await sendMail(
    ctx,
    email,
    subject,
    message,
    language,
    `password-${install}`,
    { code: true },
  );
  if (!sent) {
    // An email that was not sent does not use up the day's.
    await ctx.db.run(
      "DELETE FROM password_mails WHERE rowid = ?",
      taken.lastRowId,
    );
    return reply(502, { error: NOT_SENT });
  }
  return reply(202, { sent: true });
}
