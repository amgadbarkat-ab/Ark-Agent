/** A stand-in for Microsoft Graph with General@ in it, for the tests of the mail reader (mail.ts). */
type Header = { name: string; value: string };
type Stored = {
  /** The sender, as Graph gives it: the name and the address, each in its own field. */
  from: { address?: string; name?: string };
  /** The headers above To and Cc, as they arrived. */
  trace: Header[];
  id: string;
  internetMessageId: string;
  to: string[];
  cc: string[];
  /** The raw To header, when Exchange lists something else in toRecipients (an alias). */
  rawTo?: string;
  subject: string;
  text: string;
  inReplyTo?: string;
  isRead: boolean;
  receivedDateTime: string;
};

export const SETTINGS = {
  tenantId: "contoso-tenant-id",
  clientId: "board-app-id",
  clientSecret: "app-secret",
  mailbox: "General@blackark.uk",
};

const line = (name: string, value: string): Header => ({ name, value });
/**
 * How Exchange Online writes a message's way in, newest first: a move between its own servers, what it
 * found of the sender, and the server that took the message. What the message had before is below.
 */
export const taken = (check: string | null, before: Header[] = []) => [
  line(
    "Received",
    "from AM7EUR06FT031.eop-eur06.prod.protection.outlook.com\r\n (2603:10a6:20b:3ba:cafe::26) by AS9PR05CA0046.outlook.office365.com\r\n (2603:10a6:20b:3ba::33) with Microsoft SMTP Server id 15.20.8000.1; Mon, 23 Nov 2026 09:01:02 +0000",
  ),
  ...(check === null ? [] : [line("Authentication-Results", check)]),
  line(
    "Received-SPF",
    "Pass (protection.outlook.com: domain of example.com designates 203.0.113.9 as permitted sender) receiver=protection.outlook.com",
  ),
  line(
    "Received",
    "from mail.example.com (203.0.113.9) by\r\n AM7EUR06FT031.mail.protection.outlook.com (10.233.255.57) with Microsoft SMTP\r\n Server id 15.20.8000.1 via Frontend Transport; Mon, 23 Nov 2026 09:01:01 +0000",
  ),
  ...before,
];

let made = 0;
export const startAgain = () => {
  made = 0;
};
export function mail(fields: {
  to?: string[];
  cc?: string[];
  rawTo?: string;
  subject?: string;
  text?: string;
  inReplyTo?: string;
  isRead?: boolean;
  received?: string;
  checks?: string[];
  trace?: Header[];
  from?: Stored["from"];
}): Stored {
  made += 1;
  return {
    id: `g${made}`,
    internetMessageId: `<m${made}@x>`,
    to: fields.to ?? ["general@blackark.uk"],
    cc: fields.cc ?? [],
    ...(fields.rawTo ? { rawTo: fields.rawTo } : {}),
    subject: fields.subject ?? `Message ${made}`,
    text: fields.text ?? "Hello",
    ...(fields.inReplyTo ? { inReplyTo: fields.inReplyTo } : {}),
    from: fields.from ?? {
      address: "customer@example.com",
      name: "A Customer",
    },
    trace:
      fields.trace ??
      taken(
        fields.checks?.[0] ?? null,
        fields.checks
          ?.slice(1)
          .map((value) => line("Authentication-Results", value)),
      ),
    isRead: fields.isRead ?? false,
    // Each one a minute after the last, so "newest first" has an order to keep.
    receivedDateTime:
      fields.received ??
      new Date(Date.UTC(2026, 10, 23, 9, made)).toISOString(),
  };
}

/**
 * A stand-in for Microsoft Graph and its sign-in, holding General@'s Inbox. It answers only the
 * requests the board should make, records every one, and refuses anything without the token.
 */
export function graph(messages: Stored[], options: { nextLink?: string } = {}) {
  const requests: string[] = [];
  const recipients = (list: string[]) =>
    list.map((address) => ({ emailAddress: { address, name: address } }));
  const rawHeaders = (m: Stored) => [
    ...m.trace,
    { name: "To", value: m.rawTo ?? m.to.join(", ") },
    ...(m.cc.length ? [{ name: "Cc", value: m.cc.join(", ") }] : []),
    ...(m.inReplyTo ? [{ name: "In-Reply-To", value: m.inReplyTo }] : []),
  ];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    if (url.hostname === "login.microsoftonline.com") {
      const form = new URLSearchParams(String(init?.body));
      requests.push(`${method} ${url.pathname} ${form.get("grant_type")}`);
      const ok =
        url.pathname === `/${SETTINGS.tenantId}/oauth2/v2.0/token` &&
        form.get("client_id") === SETTINGS.clientId &&
        form.get("client_secret") === SETTINGS.clientSecret &&
        form.get("scope") === "https://graph.microsoft.com/.default";
      return ok
        ? Response.json({ access_token: "token-1", token_type: "Bearer" })
        : Response.json(
            {
              error: "invalid_client",
              error_description: `AADSTS7000215 for app ${form.get("client_id")}`,
            },
            { status: 401 },
          );
    }
    requests.push(`${method} ${url.pathname}${url.search ? "?…" : ""}`);
    if (headers.get("authorization") !== "Bearer token-1")
      return new Response("", { status: 401 });
    const base = "/v1.0/users/General%40blackark.uk";
    if (
      method === "GET" &&
      url.pathname === `${base}/mailFolders/inbox/messages`
    ) {
      const filter = url.searchParams.get("$filter") ?? "";
      const since = filter.match(/^receivedDateTime ge (\S+)$/)?.[1];
      if (
        !since ||
        url.searchParams.get("$orderby") !== "receivedDateTime desc"
      )
        return new Response("InefficientFilter", { status: 400 });
      const top = Number(url.searchParams.get("$top"));
      const skip = Number(url.searchParams.get("$skip") ?? 0);
      const recent = messages
        .filter((m) => m.receivedDateTime >= since)
        .sort((a, b) => b.receivedDateTime.localeCompare(a.receivedDateTime));
      const page = recent.slice(skip, skip + top);
      const next = new URL(url);
      next.searchParams.set("$skip", String(skip + top));
      return Response.json({
        value: page.map((m) => ({
          id: m.id,
          internetMessageId: m.internetMessageId,
          toRecipients: recipients(m.to),
          ccRecipients: recipients(m.cc),
          internetMessageHeaders: rawHeaders(m),
        })),
        ...(skip + top < recent.length
          ? { "@odata.nextLink": options.nextLink ?? next.toString() }
          : {}),
      });
    }
    const one = url.pathname.match(new RegExp(`^${base}/messages/([^/]+)$`));
    const stored =
      one &&
      messages.find((m) => m.id === decodeURIComponent(one[1] as string));
    if (stored && method === "GET") {
      const text = headers.get("prefer") === 'outlook.body-content-type="text"';
      return Response.json({
        id: stored.id,
        internetMessageId: stored.internetMessageId,
        subject: stored.subject,
        from: { emailAddress: stored.from },
        toRecipients: recipients(stored.to),
        ccRecipients: recipients(stored.cc),
        body: text
          ? { contentType: "text", content: stored.text }
          : { contentType: "html", content: `<p>${stored.text}</p>` },
        internetMessageHeaders: rawHeaders(stored),
      });
    }
    if (stored && method === "PATCH") {
      const body = JSON.parse(String(init?.body));
      if (JSON.stringify(body) !== '{"isRead":true}')
        return new Response("", { status: 400 });
      stored.isRead = true;
      return Response.json({ id: stored.id, isRead: true });
    }
    return new Response("", { status: 404 });
  }) as typeof fetch;
  return { requests, fetch: fetcher };
}

export const NOW = () => Date.UTC(2026, 10, 23, 12, 0);
