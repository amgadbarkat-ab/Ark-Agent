/**
 * The General@ mailbox through Microsoft Graph, for support cases (Amgad, 23 Nov 2026, #149: Graph
 * in place of IMAP).
 *
 * support@blackark.uk is an alias of General@blackark.uk. The board signs in as an Entra app with
 * client credentials (MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET), never as a person, and takes
 * ONLY messages whose To or Cc holds support@blackark.uk:
 * - it lists the messages in General@'s Inbox from the last 14 days, read or not (staff may open
 *   one in Outlook first), asking only for their ids, Message-IDs, recipients and headers;
 * - "sent to support@" is decided from Graph's recipients AND the raw To and Cc headers: for mail
 *   to the alias, Exchange lists General@ in `toRecipients` and keeps support@ only in the header
 *   (live, 24 Nov);
 * - it skips any Message-ID the board already took, and fetches in full only the rest whose To or
 *   Cc holds support@ exactly. A GET never marks a message read;
 * - only a message the board took is marked read (`isRead: true`). Nothing else is ever changed: no
 *   message is moved, deleted, flagged or sent, and everything else in General@ stays as it was.
 *
 * The app needs the application permission Mail.ReadWrite (to set isRead), with admin consent, and an
 * Exchange ApplicationAccessPolicy that limits it to General@ alone (README, "Support mailbox"). A run
 * looks at mail from the last 14 days, newest first, at most `pages` pages of 50, and takes at
 * most `limit` messages (5 by default), so it stays well inside a Worker's 50 subrequests:
 * 1 token + 4 pages + 5 reads + 5 marks = 15.
 */
import { Buffer } from "node:buffer";
import {
  GRAPH,
  type GraphApp,
  GraphError,
  graphToken,
} from "../microsoft-graph";
import {
  type MailMessage,
  type MailSource,
  mailAddress,
  SUPPORT_ADDRESS,
  sentToSupport,
} from "./intake";
import type { OutgoingMail, ReplyMailer } from "./replies";

export type GraphSettings = GraphApp & {
  /** The mailbox to read: General@blackark.uk. */
  mailbox: string;
};

const PAGE = 50;

type Address = { emailAddress?: { address?: string; name?: string } };
type Header = { name?: string; value?: string };
type ListedMessage = {
  id: string;
  internetMessageId?: string;
  toRecipients?: Address[];
  ccRecipients?: Address[];
  internetMessageHeaders?: Header[];
};
type FullMessage = ListedMessage & {
  subject?: string;
  from?: Address;
  body?: { contentType?: string; content?: string };
};

/** The addresses in a raw header such as `To: Support <support@blackark.uk>, a@b.c`, lower-case. */
function headerAddresses(
  headers: Header[] | undefined,
  name: string,
): string[] {
  return (headers ?? [])
    .filter((header) => header.name?.toLowerCase() === name)
    .flatMap(
      (header) =>
        (header.value ?? "")
          .slice(0, 4000)
          .match(/[^\s<>(),;:"']+@[^\s<>(),;:"']+/g) ?? [],
    )
    .map((address) => address.toLowerCase());
}

/** To and Cc as Graph lists them, together with the raw headers (where an alias survives). */
function recipients(message: ListedMessage): { to: string[]; cc: string[] } {
  const unique = (list: string[]) => [...new Set(list)];
  return {
    to: unique([
      ...addresses(message.toRecipients),
      ...headerAddresses(message.internetMessageHeaders, "to"),
    ]),
    cc: unique([
      ...addresses(message.ccRecipients),
      ...headerAddresses(message.internetMessageHeaders, "cc"),
    ]),
  };
}

const MAX_RESULT = 4000;
const named = (header: Header, name: string) =>
  header.name?.toLowerCase() === name;
const RESULTS = "authentication-results";

/** The words that a result gives a method, such as "fail" for "spf=fail". */
const wordsOf = (text: string, method: string) =>
  [...text.matchAll(new RegExp(`(?:^|[\\s;])${method}=([a-z]+)`, "g"))].map(
    (found) => found[1] as string,
  );

/**
 * Whether the mail system found that a message does not come from the address it shows: the overall
 * result (compauth) says so in any Authentication-Results header; or, where one gives none, DMARC does,
 * or SPF without a good signature.
 */
function failed(headers: Header[]): boolean {
  return headers
    .filter((header) => named(header, RESULTS))
    .some((header) => {
      const text = (header.value ?? "").slice(0, MAX_RESULT).toLowerCase();
      const overall = wordsOf(text, "compauth");
      const dmarc = wordsOf(text, "dmarc");
      if (overall.includes("fail")) return true;
      if (overall.some((one) => one.endsWith("pass"))) return false;
      if (dmarc.includes("fail")) return true;
      return (
        !dmarc.includes("pass") &&
        !wordsOf(text, "dkim").includes("pass") &&
        wordsOf(text, "spf").some((one) => one === "fail" || one === "softfail")
      );
    });
}

/** Without the remarks in brackets, on one line. */
const withoutRemarks = (text: string) =>
  text
    .toLowerCase()
    .replace(/\([^()]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** A move between Exchange Online's own servers, and the server that takes a message from outside. */
const MOVED =
  /^from [a-z0-9.-]+\.outlook\.com by [a-z0-9.-]+\.(?:outlook|office365)\.com with /;
const TAKEN_IN =
  /^from \S+ by [a-z0-9-]+\.mail\.protection\.outlook\.com with /;

/**
 * The result that Exchange Online itself wrote when it took the message in, or null. It names no
 * server, so it is known by its place: the first of all, above the line of the server that took the
 * message in, with only moves between Exchange's own servers before it. All that came with the message
 * is below that line. One that is too long to be read whole is none.
 */
function ownResult(headers: Header[]): string | null {
  const at = headers.findIndex((header) => named(header, RESULTS));
  const value = headers[at]?.value ?? "";
  if (at < 0 || value.length > MAX_RESULT) return null;
  const way = (from: number, to?: number) =>
    headers
      .slice(from, to)
      .filter((header) => named(header, "received"))
      .map((header) =>
        withoutRemarks((header.value ?? "").slice(0, MAX_RESULT)),
      );
  const above = way(0, at);
  const ours =
    above.every((line) => MOVED.test(line) && !TAKEN_IN.test(line)) &&
    TAKEN_IN.test(way(at)[0] ?? "");
  return ours ? withoutRemarks(value) : null;
}

/**
 * Microsoft's reasons for an overall pass that rest on the address's own site: SPF or a signature of
 * that site (100, 101, 102), the same with no DMARC record (109), or an organisation at Microsoft whose
 * site it is (115). Not: names of servers (103, 104, 116), a change on the way (108), errors (111, 112),
 * another's word (130) or how earlier mail went (701 to 704).
 * learn.microsoft.com/defender-office-365/message-headers-eop-mdo
 */
const OWN_REASONS = ["100", "101", "102", "109", "115"];

/**
 * Whether Exchange clearly found that a message comes from the address it shows: its own result, of the
 * form it writes and nothing else, says that the overall check passed, for this address's site, by DMARC
 * or for one of the reasons above. Where anything is missing, unknown or there twice, it is no pass.
 */
function clearlyPassed(headers: Header[], address: string | null): boolean {
  const parts = ownResult(headers)
    ?.split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) =>
      /^(spf|dkim|dmarc|compauth)=([a-z]+)((?: [a-z.]+=[^\s;"()=]*)*)$/.exec(
        part,
      ),
    );
  if (!address || !parts?.length || parts.includes(null)) return false;
  const of = (method: string) => parts.filter((part) => part?.[1] === method);
  const [overall, dmarc] = [of("compauth"), of("dmarc")];
  if (overall.length !== 1 || dmarc.length !== 1) return false;
  const given = (part: (typeof parts)[number] | undefined, name: string) =>
    (part?.[3] ?? "")
      .split(" ")
      .filter((one) => one.startsWith(`${name}=`))
      .map((one) => one.slice(name.length + 1))
      .join();
  return (
    overall[0]?.[2] === "pass" &&
    given(dmarc[0], "header.from") ===
      address.slice(address.lastIndexOf("@") + 1).toLowerCase() &&
    (dmarc[0]?.[2] === "pass" ||
      (dmarc[0]?.[2] !== "fail" &&
        OWN_REASONS.includes(given(overall[0], "reason"))))
  );
}

/** "failed" for staff to be warned of, "passed" for a clear pass, and nothing for all between. */
function senderCheck(
  headers: Header[],
  address: string | null,
): "passed" | "failed" | undefined {
  if (failed(headers)) return "failed";
  return clearlyPassed(headers, address) ? "passed" : undefined;
}

function bare(id: string | undefined): string | undefined {
  const text = id?.trim().replace(/^<|>$/g, "");
  return text ? text.slice(0, 300) : undefined;
}

function addresses(list: Address[] | undefined): string[] {
  return (list ?? [])
    .map((one) => one.emailAddress?.address?.trim().toLowerCase() ?? "")
    .filter(Boolean);
}

/** The sender's address and name, each from its own field. */
function sender(
  from: Address | undefined,
): Pick<MailMessage, "from" | "fromName"> {
  const name = from?.emailAddress?.name?.trim();
  return {
    from: mailAddress(from?.emailAddress?.address),
    ...(name ? { fromName: name } : {}),
  };
}

/** Reads General@ through Graph. `fetcher` is a stand-in in the tests. */
export function graphMailbox(
  settings: GraphSettings,
  options: {
    supportAddress?: string;
    limit?: number;
    pages?: number;
    /** How far back to look, in days (14). Older unread mail is left for a person. */
    days?: number;
    fetch?: typeof fetch;
    now?: () => number;
  } = {},
): MailSource & { close(): Promise<void> } {
  const fetcher = options.fetch ?? fetch;
  const address = options.supportAddress ?? SUPPORT_ADDRESS;
  const box = `${GRAPH}/users/${encodeURIComponent(settings.mailbox)}`;
  const graphIdOf = new Map<string, string>();
  let token: string | null = null;

  const call = async (
    url: string,
    init: RequestInit = {},
  ): Promise<Response> => {
    token ??= await graphToken(settings, fetcher);
    const response = await fetcher(url, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        ...((init.headers as Record<string, string> | undefined) ?? {}),
      },
    });
    if (!response.ok)
      throw new GraphError(
        `${init.method ?? "GET"} refused (HTTP ${response.status})`,
      );
    return response;
  };

  return {
    async unseen(taken = async () => false) {
      const limit = options.limit ?? 5;
      const chosen: string[] = [];
      const since = new Date(
        (options.now ?? Date.now)() - (options.days ?? 14) * 86_400_000,
      ).toISOString();
      // Graph sorts only on a property the filter names first, in the same order.
      let next: string | null =
        `${box}/mailFolders/inbox/messages?${new URLSearchParams({
          // Read or not: whether a person opened it in Outlook says nothing about the board.
          $filter: `receivedDateTime ge ${since}`,
          $orderby: "receivedDateTime desc",
          $select:
            "id,internetMessageId,toRecipients,ccRecipients,internetMessageHeaders",
          $top: String(PAGE),
        })}`;
      for (
        let page = 0;
        next && page < (options.pages ?? 4) && chosen.length < limit;
        page++
      ) {
        const listed = (await (await call(next)).json()) as {
          value?: ListedMessage[];
          "@odata.nextLink"?: string;
        };
        for (const one of listed.value ?? []) {
          if (chosen.length >= limit) break;
          if (
            typeof one.id !== "string" ||
            !sentToSupport(recipients(one), address)
          )
            continue;
          const messageId = bare(one.internetMessageId);
          // Already a case or a note: not fetched again, and it does not use up the run.
          if (messageId && (await taken(messageId))) continue;
          chosen.push(one.id);
        }
        const link = listed["@odata.nextLink"];
        // Follow only Graph's own next page, never a link to anywhere else.
        next = link?.startsWith(`${GRAPH}/`) ? link : null;
      }

      const out: MailMessage[] = [];
      // Newest were found first; they are handled oldest first, so a reply follows its original.
      for (const graphId of chosen.reverse()) {
        const full = (await (
          await call(
            `${box}/messages/${encodeURIComponent(graphId)}?${new URLSearchParams(
              {
                $select:
                  "id,internetMessageId,subject,from,toRecipients,ccRecipients,body,internetMessageHeaders",
              },
            )}`,
            { headers: { prefer: 'outlook.body-content-type="text"' } },
          )
        ).json()) as FullMessage;
        const { to, cc } = recipients(full);
        // Checked again on the message itself, exactly, before anything is done with it.
        if (!sentToSupport({ to, cc }, address)) continue;
        const id = bare(full.internetMessageId) ?? `graph-${graphId}`;
        graphIdOf.set(id, graphId);
        const inReplyTo = bare(
          full.internetMessageHeaders?.find(
            (header) => header.name?.toLowerCase() === "in-reply-to",
          )?.value,
        );
        const shown = sender(full.from);
        const check = senderCheck(
          full.internetMessageHeaders ?? [],
          shown.from,
        );
        out.push({
          id,
          ...(inReplyTo ? { inReplyTo } : {}),
          ...shown,
          to,
          cc,
          subject: (full.subject ?? "").slice(0, 300),
          text: (full.body?.content ?? "").slice(0, 20_000),
          ...(check ? { check } : {}),
        });
      }
      return out;
    },
    async markSeen(id) {
      const graphId = graphIdOf.get(id);
      if (graphId === undefined) return;
      await call(`${box}/messages/${encodeURIComponent(graphId)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ isRead: true }),
      });
      graphIdOf.delete(id);
    },
    async close() {
      token = null;
    },
  };
}

// ---- Replies (Gap 3) ---------------------------------------------------------------------------

const MIME_EMAIL = /^[^\s@<>()",;:]{1,64}@[A-Za-z0-9.-]{1,253}$/;

function base64Lines(text: string): string {
  const encoded = Buffer.from(text, "utf8").toString("base64");
  return encoded.match(/.{1,76}/g)?.join("\r\n") ?? "";
}

/** A header value as RFC 2047 encoded words, each well under 76 characters. */
function encodedWords(text: string): string {
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const words: string[] = [];
  let chunk = "";
  for (const char of text) {
    if (Buffer.byteLength(chunk + char, "utf8") > 42) {
      words.push(chunk);
      chunk = "";
    }
    chunk += char;
  }
  if (chunk) words.push(chunk);
  return words
    .map(
      (word) => `=?UTF-8?B?${Buffer.from(word, "utf8").toString("base64")}?=`,
    )
    .join("\r\n ");
}

/**
 * One reply as a MIME message: plain text and HTML, From the mailbox that sends it (General@) and
 * Reply-To the support address. Built
 * here rather than as Graph's JSON message so the email carries both parts, and so nothing a person
 * typed can reach a header (the address is checked, the subject encoded).
 */
export function replyMime(
  mail: OutgoingMail,
  options: {
    from: string;
    replyTo: string;
    fromName?: string;
    now: number;
    random: string;
  },
): string {
  if (
    !MIME_EMAIL.test(mail.to) ||
    !MIME_EMAIL.test(options.from) ||
    !MIME_EMAIL.test(options.replyTo)
  )
    throw new GraphError("not an email address");
  const boundary = `ark-${options.random}`;
  const name = options.fromName ?? "BlackArk Support";
  const date = new Date(options.now).toUTCString().replace("GMT", "+0000");
  return [
    `From: ${name} <${options.from}>`,
    `Reply-To: ${name} <${options.replyTo}>`,
    `To: <${mail.to}>`,
    `Subject: ${encodedWords(mail.subject.replace(/[\r\n]+/g, " "))}`,
    `Date: ${date}`,
    `Message-ID: <case-${mail.caseNumber}.${options.random}@blackark.uk>`,
    `Content-Language: ${mail.language}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(mail.text),
    `--${boundary}`,
    "Content-Type: text/html; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(mail.html),
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

/**
 * Sends replies from General@ through Graph `sendMail` (application permission Mail.Send, limited
 * to General@ by the same ApplicationAccessPolicy as the reader). From is General@ itself (Amgad,
 * 24 Nov 2026: support@ is not a sending address; Exchange sent it as General@ anyway), Reply-To is
 * support@, which lands in General@ too, so the customer's answer comes back to the case by its
 * "[Case #N]" tag. A copy stays in General@'s Sent Items.
 */
export function graphSender(
  settings: GraphSettings,
  options: {
    /** Where answers go: support@ (an alias of General@). */
    replyTo?: string;
    fetch?: typeof fetch;
    now?: () => number;
    random?: () => string;
  } = {},
): ReplyMailer {
  const fetcher = options.fetch ?? fetch;
  const replyTo = options.replyTo ?? SUPPORT_ADDRESS;
  return {
    async send(mail) {
      const mime = replyMime(mail, {
        from: settings.mailbox,
        replyTo,
        now: (options.now ?? Date.now)(),
        random:
          options.random?.() ??
          Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString(
            "hex",
          ),
      });
      const token = await graphToken(settings, fetcher);
      const response = await fetcher(
        `${GRAPH}/users/${encodeURIComponent(settings.mailbox)}/sendMail`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "text/plain",
          },
          body: Buffer.from(mime, "utf8").toString("base64"),
        },
      );
      if (response.status !== 202 && !response.ok)
        throw new GraphError(`sendMail refused (HTTP ${response.status})`);
    },
  };
}
