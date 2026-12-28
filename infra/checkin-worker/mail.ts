/**
 * Email from blackark.uk (lib.php ark_send_mail, ark_email_html): the text as written (text/plain),
 * and the same words in BlackArk's look (text/html), from no-reply@ with Reply-To General@. The Worker
 * sends it through Microsoft Graph (`graphMailer`) once its three settings are there; until then it asks
 * blackark.uk's mail/ on one.com to (`blackarkMailer`). The tests write it to a folder, byte for byte as
 * the PHP's test outbox did.
 *
 * NO EMAIL IS EVER TRIED AGAIN HERE. A mailer says one of three things: sent (it returns), certainly not
 * sent (`NotSent`), or no clear answer (any other error), which counts as sent, since the email may
 * have gone. The person who asked is told of the second; the Control Board counts both.
 *
 * ONE TOTAL FOR EVERYTHING MICROSOFT IS ASKED TO SEND (`mail_sends`): each email takes its place in the
 * database before it is handed over, and a try that failed keeps it.
 */
import {
  GRAPH,
  type GraphApp,
  GraphError,
  graphSignIn,
} from "../microsoft-graph";
import { base64url, hmacHex, randomBytes, toBase64, utf8 } from "./crypto";
import type { Ctx } from "./ctx";
import { h, phpTrim } from "./php";

/** One message, ready to go: what the PHP wrote after "To:" and "Subject:". */
export type Mail = {
  to: string;
  /** The encoded Subject header value (=?UTF-8?B?…?=). */
  subject: string;
  /** Where an answer goes, or "". */
  replyTo: string;
  /** From, Reply-To, MIME-Version and Content-Type, each ending in CRLF. */
  headers: string;
  /** The multipart body. */
  body: string;
  /** What it was made from: blackark.uk's mail/ makes the same message of these again. */
  subjectText: string;
  text: string;
  /** The same words in BlackArk's look. */
  html: string;
  language: string;
  /** It carries a code for the person alone: a header of its own says so (shared/code-mail.ts). */
  code: boolean;
  /** It is about a free trial, which may take half of the total only. */
  trial: boolean;
  /** The PHP's outbox file name, without .eml (tests only). */
  name: string;
};

export interface Mailer {
  /** Resolves when the email is taken, throws `NotSent` when it certainly was not. */
  send(mail: Mail): Promise<void>;
  /** Throws when no email can be sent now, whoever it is for. Without it, nothing is known. */
  ready?(): Promise<void>;
  /** Every email counts towards the total (`takePlace`). */
  limited?: boolean;
}

/** Why an email was not sent: what the Control Board counts apart. */
type NotSentKind = "not_sent" | "address" | "limit";

/** The email was certainly not sent. Its message is our own words: never an address or a code. */
export class NotSent extends Error {
  override name = "NotSent";
  constructor(
    message: string,
    readonly kind: NotSentKind = "not_sent",
  ) {
    super(message);
  }
}

/** No clear answer, in our own words. */
class Unclear extends Error {
  override name = "Unclear";
}

/** What the person who asked for the email reads: the same whoever it was for. */
export const NOT_SENT =
  "The email could not be sent. Try again in a few minutes, or contact BlackArk.";

export const NO_MAILER: Mailer = { send: async () => undefined };

const chunk76 = (text: string) =>
  (text.match(/.{1,76}/g) ?? []).map((line) => `${line}\r\n`).join("");

/** lib.php ark_two_languages: English first, then the customer's own language, in the subject too. */
export const twoLanguages = (
  english: readonly [subject: string, text: string],
  own: readonly [subject: string, text: string],
  language: string,
): readonly [subject: string, text: string] =>
  language === "en"
    ? english
    : [`${english[0]} / ${own[0]}`, `${english[1]}\n\n---\n\n${own[1]}`];

/** lib.php ark_email_html: the approved text in BlackArk's look, nothing added but the tile and name. */
export function emailHtml(
  base: string,
  text: string,
  language: string,
  title: string,
): string {
  const font =
    "Geist,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const sections = text.replace(/\r\n/g, "\n").split(/\n-{3,}\n/);
  const parts = sections.map((section, index) => {
    const lang = index === sections.length - 1 ? language : "en";
    const paragraphs = phpTrim(section)
      .split(/\n{2,}/)
      .map((paragraph) => {
        const lines = paragraph.split("\n").map((raw) => {
          const line = phpTrim(raw);
          return /^https:\/\/[^\s<>"]+$/.test(line)
            ? `<a href="${h(line)}" style="color:#ff9a3c;text-decoration:underline;word-break:break-all;">${h(line)}</a>`
            : h(line);
        });
        return `<p style="margin:0 0 16px;">${lines.join("<br>")}</p>`;
      });
    return `<div lang="${h(lang)}">${paragraphs.join("")}</div>`;
  });
  const rule =
    '<hr style="border:0;border-top:1px solid #2a211b;margin:24px 0;">';
  return (
    `<!doctype html><html lang="${h(sections.length > 1 ? "en" : language)}"><head><meta charset="utf-8">` +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark">' +
    `<title>${h(title)}</title></head>` +
    '<body style="margin:0;padding:0;background:#070504;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#070504;"><tr><td align="center" style="padding:24px 12px;">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">' +
    `<tr><td style="padding:0 4px 20px;font-family:${font};font-size:16px;font-weight:600;color:#f3f2ef;">` +
    `<img src="${h(`${base}/brand/favicon-192.png`)}" width="28" height="28" alt="" style="vertical-align:middle;border:0;border-radius:6px;margin-right:10px;">BlackArk</td></tr>` +
    `<tr><td style="background:#110b07;border:1px solid #2a211b;border-radius:12px;padding:28px 24px;font-family:${font};font-size:15px;line-height:1.6;color:#f3f2ef;">` +
    '<div style="height:3px;width:56px;border-radius:2px;background:#ff7a1a;background-image:linear-gradient(105deg,#ffb067,#ff7a1a 38%,#f2551b 78%,#e5481a);margin:0 0 20px;"></div>' +
    parts.join(rule) +
    "</td></tr>" +
    `<tr><td style="padding:16px 4px 0;font-family:${font};font-size:12px;color:#9b9893;">BlackArk · <a href="https://blackark.uk/" style="color:#9b9893;">blackark.uk</a></td></tr>` +
    "</table></td></tr></table></body></html>"
  );
}

/**
 * Notes for the Control Board that an email was not sent, or had no clear answer: which of the two and
 * when, for a day. Never whom it was for. A note that cannot be kept changes nothing for the caller.
 */
async function noteFailure(
  ctx: Ctx,
  kind: NotSentKind | "unclear",
  error: unknown,
): Promise<void> {
  // Only our own words, or an error's name: what another service or library wrote may hold anything.
  const why =
    error instanceof NotSent ||
    error instanceof Unclear ||
    error instanceof GraphError
      ? error.message
      : error instanceof Error
        ? error.name
        : "unknown";
  ctx.log(
    kind === "unclear"
      ? `ark-mail: no clear answer, counted as sent: ${why}`
      : `ark-mail: not sent: ${why}`,
  );
  try {
    await ctx.db.run(
      "INSERT INTO mail_failures (kind, at) VALUES (?, ?)",
      kind,
      ctx.time(),
    );
  } catch {
    ctx.log("ark-mail: the count for the Control Board was not kept");
  }
}

/**
 * The most emails through Microsoft: in how many seconds, how many in all, and how many of them about free
 * trials, so that password codes and low-balance emails always have room. Exchange itself takes 30 a
 * minute from one mailbox.
 */
const LIMITS = [
  { seconds: 60, all: 20, trials: 10 },
  { seconds: 3600, all: 300, trials: 150 },
  { seconds: 86400, all: 1500, trials: 750 },
];

/** True while every limit has room, as SQL over `mail_sends`, with its values. */
function room(at: number, trial: boolean): { sql: string; values: number[] } {
  const parts = LIMITS.flatMap(({ seconds, all, trials }) => [
    { where: "at > ?", from: at - seconds, most: all },
    ...(trial
      ? [
          {
            where: "kind = 'trial' AND at > ?",
            from: at - seconds,
            most: trials,
          },
        ]
      : []),
  ]);
  return {
    sql: parts
      .map(
        ({ where }) => `(SELECT COUNT(*) FROM mail_sends WHERE ${where}) < ?`,
      )
      .join(" AND "),
    values: parts.flatMap(({ from, most }) => [from, most]),
  };
}

const FULL = () =>
  new NotSent("the most emails for now were reached (mail_sends).", "limit");
const UNCOUNTED = () =>
  new NotSent("the emails sent could not be counted (mail_sends).");

/** Takes one email's place, before it is handed over. A try that fails keeps it. */
async function takePlace(ctx: Ctx, trial: boolean): Promise<void> {
  const at = ctx.time();
  const free = room(at, trial);
  // Counted and written in one statement: two requests at once cannot both be the last allowed.
  const taken = await ctx.db
    .run(
      `INSERT INTO mail_sends (kind, at) SELECT ?, ? WHERE ${free.sql}`,
      trial ? "trial" : "other",
      at,
      ...free.values,
    )
    .catch(() => {
      throw UNCOUNTED();
    });
  if (taken.changes === 0) throw FULL();
}

/** Whether an email could be sent now, as far as that can be known without sending one. */
export async function mailReady(ctx: Ctx): Promise<boolean> {
  try {
    if (ctx.mailer.limited) {
      const free = room(ctx.time(), false);
      const open = await ctx.db
        .value(`SELECT ${free.sql}`, ...free.values)
        .catch(() => {
          throw UNCOUNTED();
        });
      if (!open) throw FULL();
    }
    await ctx.mailer.ready?.();
    return true;
  } catch (error) {
    await noteFailure(
      ctx,
      error instanceof NotSent ? error.kind : "not_sent",
      error,
    );
    return false;
  }
}

/**
 * lib.php ark_send_mail: one email, the text and its HTML. False only when it was certainly not sent;
 * never fails the request that sends it.
 */
export async function sendMail(
  ctx: Ctx,
  to: string,
  subjectText: string,
  body: string,
  language: string,
  name: string,
  { code = false, trial = false }: { code?: boolean; trial?: boolean } = {},
): Promise<boolean> {
  const from = ctx.text("phone_low_email_from", "no-reply@blackark.uk");
  const replyTo = ctx.text("phone_low_email_reply_to", "");
  const boundary = `ark-${Array.from(randomBytes(12), (b) => b.toString(16).padStart(2, "0")).join("")}`;
  const headers =
    `From: ${from}\r\n` +
    (replyTo !== "" ? `Reply-To: ${replyTo}\r\n` : "") +
    (code ? "X-Ark-Mail: code\r\n" : "") +
    `MIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary="${boundary}"\r\n`;
  const subject = `=?UTF-8?B?${toBase64(utf8(subjectText))}?=`;
  const html = emailHtml(ctx.base(), body, language, subjectText);
  const encoded =
    `--${boundary}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n` +
    chunk76(toBase64(utf8(body))) +
    `--${boundary}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n` +
    chunk76(toBase64(utf8(html))) +
    `--${boundary}--\r\n`;
  try {
    if (ctx.mailer.limited) await takePlace(ctx, trial);
    await ctx.mailer.send({
      to,
      subject,
      replyTo,
      headers,
      body: encoded,
      subjectText,
      text: body,
      html,
      language,
      name,
      code,
      trial,
    });
    return true;
  } catch (error) {
    const kind = error instanceof NotSent ? error.kind : "unclear";
    await noteFailure(ctx, kind, error);
    return kind === "unclear";
  }
}

/**
 * The mailer without Graph's settings: blackark.uk's own mail/ on one.com, which sends each email as the
 * PHP always did. It is told to whom and what, signed with `mail_secret`; the sender and the look are its own.
 */
export function blackarkMailer(options: {
  url: string;
  secret: string;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  now?: () => number;
}): Mailer {
  const call = options.fetch ?? ((input, init) => fetch(input, init));
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  return {
    async send(mail) {
      if (options.url === "" || options.secret.length < 32)
        throw new NotSent("mail_url or mail_secret is not set.");
      const body = JSON.stringify({
        to: mail.to,
        subject: mail.subjectText,
        text: mail.text,
        language: mail.language,
        name: mail.name,
        ...(mail.code ? { code: true } : {}),
      });
      const time = String(now());
      const nonce = base64url(randomBytes(18));
      const response = await call(options.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Ark-Time": time,
          "X-Ark-Nonce": nonce,
          "X-Ark-Signature": await hmacHex(
            options.secret,
            `${time}.${nonce}.${body}`,
          ),
        },
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 200) return;
      const said = `blackark.uk answered ${response.status}.`;
      const answer = (await response.json().catch(() => null)) as {
        sent?: unknown;
        error?: unknown;
      } | null;
      // mail/ says so itself when an email was not sent (an older one, without its secret, only that it
      // is not configured); 409 is one it took before.
      if (
        answer?.sent === false ||
        (response.status === 503 && answer?.error === "Not configured.") ||
        (refused(response.status) && response.status !== 409)
      )
        throw new NotSent(said);
      throw new Unclear(said);
    },
  };
}

/** A refusal: what was asked was not done. 408 is no clear answer, as every 5xx is. */
const refused = (status: number) =>
  status >= 400 && status < 500 && status !== 408;

/** The Worker's own Microsoft app, when all three of its settings are there. */
export function graphApp(config: Record<string, unknown>): GraphApp | null {
  const text = (key: string) =>
    typeof config[key] === "string" ? (config[key] as string).trim() : "";
  const app = {
    tenantId: text("mail_tenant_id"),
    clientId: text("mail_client_id"),
    clientSecret: text("mail_client_secret"),
  };
  return app.tenantId && app.clientId && app.clientSecret ? app : null;
}

/** One sign-in, kept in memory for as long as it is good, for the settings it was made with. */
export type SignIn = {
  current: { app: string; token: string; until: number } | null;
};

/** A sign-in is not used in its last five minutes. */
const SPARE_SECONDS = 300;

/**
 * Sends as `sender` through Graph's sendMail. The app may send as that one mailbox and read nothing. No
 * copy stays in Sent Items: a code is for the person alone. Graph takes one body, so the HTML goes and
 * Exchange writes the plain text beside it.
 */
export function graphMailer(options: {
  app: GraphApp;
  sender: string;
  signIn: SignIn;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  now?: () => number;
}): Mailer {
  const { app, signIn } = options;
  const call = options.fetch ?? ((input, init) => fetch(input, init));
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  const key = JSON.stringify([app.tenantId, app.clientId, app.clientSecret]);
  /** Whatever goes wrong here, no email has been handed over yet. */
  async function token(): Promise<string> {
    const kept = signIn.current;
    if (kept?.app === key && kept.until > now()) return kept.token;
    try {
      const made = await graphSignIn(app, {
        fetch: call,
        tenantSetting: "MAIL_TENANT_ID",
        signal: AbortSignal.timeout(5_000),
      });
      signIn.current = {
        app: key,
        token: made.token,
        until: now() + made.seconds - SPARE_SECONDS,
      };
      return made.token;
    } catch (error) {
      throw new NotSent(
        error instanceof GraphError
          ? error.message
          : "Microsoft's sign-in could not be reached.",
      );
    }
  }
  return {
    limited: true,
    async ready() {
      await token();
    },
    async send(mail) {
      const bearer = await token();
      const to = (address: string) => [{ emailAddress: { address } }];
      const response = await call(
        `${GRAPH}/users/${encodeURIComponent(options.sender)}/sendMail`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${bearer}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            message: {
              subject: mail.subjectText,
              body: { contentType: "HTML", content: mail.html },
              toRecipients: to(mail.to),
              ...(mail.replyTo ? { replyTo: to(mail.replyTo) } : {}),
              ...(mail.code
                ? {
                    internetMessageHeaders: [
                      { name: "X-Ark-Mail", value: "code" },
                    ],
                  }
                : {}),
            },
            saveToSentItems: false,
          }),
          redirect: "manual",
          signal: AbortSignal.timeout(8_000),
        },
      );
      if (response.ok) return;
      // A sign-in that is no longer taken is not kept for the next email.
      if (response.status === 401) signIn.current = null;
      const said = `sendMail answered HTTP ${response.status}`;
      if (!refused(response.status)) throw new GraphError(said);
      // 400 is about this one email, its address above all; every other refusal is about us.
      throw new NotSent(said, response.status === 400 ? "address" : "not_sent");
    },
  };
}
