/**
 * Email from blackark.uk (lib.php ark_send_mail, ark_email_html): the text as written (text/plain),
 * and the same words in BlackArk's look (text/html), as one multipart/alternative message, from
 * no-reply@ with Reply-To General@. The PHP handed it to one.com's mail(); the Worker sends it through
 * the same mailbox over SMTP (`smtpMailer`, TLS on port 465), and the tests write it to a folder,
 * byte for byte as the PHP's test outbox did.
 */
import { base64url, randomBytes, toBase64, utf8 } from "./crypto";
import type { Ctx } from "./ctx";
import { h, phpTrim } from "./php";
import type { Connect } from "./workers";

/** One message, ready to go: what the PHP wrote after "To:" and "Subject:". */
export type Mail = {
  to: string;
  /** The encoded Subject header value (=?UTF-8?B?…?=). */
  subject: string;
  /** From, Reply-To, MIME-Version and Content-Type, each ending in CRLF. */
  headers: string;
  /** The multipart body. */
  body: string;
  /** The PHP's outbox file name, without .eml (tests only). */
  name: string;
};

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

export const NO_MAILER: Mailer = { send: async () => undefined };

const chunk76 = (text: string) =>
  (text.match(/.{1,76}/g) ?? []).map((line) => `${line}\r\n`).join("");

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
    const lang = index === 0 ? language : "en";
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
    `<!doctype html><html lang="${h(language)}"><head><meta charset="utf-8">` +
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

/** lib.php ark_send_mail: one email, the text and its HTML; never fails the request that sends it. */
export async function sendMail(
  ctx: Ctx,
  to: string,
  subjectText: string,
  body: string,
  language: string,
  name: string,
): Promise<void> {
  const from = ctx.text("phone_low_email_from", "no-reply@blackark.uk");
  const replyTo = ctx.text("phone_low_email_reply_to", "");
  const boundary = `ark-${Array.from(randomBytes(12), (b) => b.toString(16).padStart(2, "0")).join("")}`;
  const headers =
    `From: ${from}\r\n` +
    (replyTo !== "" ? `Reply-To: ${replyTo}\r\n` : "") +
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
    await ctx.mailer.send({ to, subject, headers, body: encoded, name });
  } catch (error) {
    ctx.log(
      `ark-mail: not sent: ${error instanceof Error ? error.message : error}`,
    );
  }
}

export type SmtpSettings = {
  host: string;
  port: number;
  user: string;
  password: string;
  timeoutMs?: number;
};

const ADDRESS = /^[^\s<>@,]+@[^\s<>@,]+\.[^\s<>@,]+$/;

/**
 * The Worker's mailer: BlackArk's own mailbox at one.com (send.one.com, implicit TLS on port 465,
 * AUTH LOGIN), the way the phone relay sends its alert, over Cloudflare's `connect()`.
 */
export function smtpMailer(connect: Connect, settings: SmtpSettings): Mailer {
  return {
    async send(mail) {
      const from = /^From: ([^\r\n]+)/.exec(mail.headers)?.[1] ?? "";
      if (!ADDRESS.test(from) || !ADDRESS.test(mail.to))
        throw new Error("Not an email address.");
      if (!settings.host || !settings.user || !settings.password)
        throw new Error("SMTP is not set up.");
      const socket = connect(
        { hostname: settings.host, port: settings.port },
        { secureTransport: "on" },
      );
      const reader = socket.readable.getReader();
      const writer = socket.writable.getWriter();
      const decoder = new TextDecoder();
      const deadline = Date.now() + (settings.timeoutMs ?? 20_000);
      let buffer = "";
      const reply = async (...ok: number[]) => {
        for (;;) {
          const match = /(?:^|\r\n)(\d{3}) [^\r\n]*\r\n$/.exec(buffer);
          if (match) {
            const code = Number(match[1]);
            const text = buffer.trim();
            buffer = "";
            if (!ok.includes(code))
              throw new Error(`The mail server said: ${text.slice(0, 200)}`);
            return;
          }
          if (Date.now() > deadline)
            throw new Error("The mail server did not answer in time.");
          const read = await reader.read();
          if (read.done || !read.value)
            throw new Error("The mail server closed the connection.");
          buffer += decoder.decode(read.value, { stream: true });
        }
      };
      const write = (text: string) => writer.write(utf8(text));
      const say = async (line: string, ...ok: number[]) => {
        await write(`${line}\r\n`);
        await reply(...ok);
      };
      const b64 = (text: string) => toBase64(utf8(text));
      try {
        await reply(220);
        await say("EHLO blackark-checkin", 250);
        await say("AUTH LOGIN", 334);
        await say(b64(settings.user), 334);
        await say(b64(settings.password), 235);
        await say(`MAIL FROM:<${from}>`, 250);
        await say(`RCPT TO:<${mail.to}>`, 250, 251);
        await say("DATA", 354);
        const id = `<${Date.now()}.${base64url(randomBytes(9))}@blackark.uk>`;
        const date = new Date().toUTCString().replace("GMT", "+0000");
        const message = `To: ${mail.to}\r\nSubject: ${mail.subject}\r\nDate: ${date}\r\nMessage-ID: ${id}\r\n${mail.headers}\r\n${mail.body}`;
        await write(`${message.replace(/^\./gm, "..")}\r\n.\r\n`);
        await reply(250);
        await write("QUIT\r\n");
      } finally {
        reader.releaseLock();
        writer.releaseLock();
        await Promise.resolve(socket.close()).catch(() => undefined);
      }
    },
  };
}
