/**
 * Request links (Amgad, 27 Dec 2026): somebody without any access to this board, an AI seat for
 * example, writes a link that says what they ask for. A named person opens it, signs in as always,
 * sees the customer as they are now and as they would be, and approves with their passkey. Then the
 * board does that one thing, once, as the button on the customer's page would.
 *
 *   /request?do=extend&customer=<id>&until=2027-01-31&why=<reason>
 *   /request?do=issue&customer=<id>&plan=team&people=1&employees=20&until=…&why=…
 *   /request?do=free-sub-profiles&customer=<id>&count=2&until=…&why=…
 *
 * WHAT HOLDS IT
 * - A link is a question and no more: opening one changes nothing, and it carries no key.
 * - Only somebody an owner named on /requests approves. Nobody is named by default, owners included,
 *   and a reset or disabled account is named again.
 * - The passkey is asked for each request, and its answer opens that customer, those values and what the
 *   page showed (`digestOf`), nothing else.
 * - The customer is read again when the request has its row, so that no other request is between the reading
 *   and the change. When what the page showed is no longer so, it is shown again and nothing is done.
 * - One row in `link_requests` is one request to blackark.uk. The limits are in the statement that makes
 *   the row, so two tabs cannot pass them together. A lost answer is "unclear", never sent again by itself.
 * - `LIMITS`. Whatever is outside them, or is not one of the three, only leads to the customer's page.
 * - The reason is somebody else's words: shown as plain text, short, with addresses and hidden characters taken out.
 */
import { createHash, randomBytes } from "node:crypto";
import { type Context, CUSTOMER_ID, redirect, respond } from "./board";
import { type Html, html } from "./html";
import { type Lang, t, when } from "./i18n";
import type { ACTION_HANDLERS, CustomerDetail, Result } from "./manage";
import * as pages from "./pages";
import { can } from "./roles";
import type { CheckinExport } from "./sources";
import { type Sql, untilTable } from "./sql";
import { customerRows } from "./summary";

const DAY = 86_400_000;
export const LIMITS = {
  /** From today, or from the end a licence has now. */
  days: 31,
  /** By which all requests together make one customer's licence longer. */
  daysInWindow: 31,
  windowDays: 90,
  /** Licences signed from links, for all customers together: blackark.uk's signer has a daily limit too. */
  signsPerDay: 2,
  people: 5,
  employees: [5, 10, 20],
  subProfiles: 2,
  reason: 300,
} as const;

/** An ISO date from a date field, at the end of that day in Athens. */
export function dayEnd(value: string): string | null {
  const time = Date.parse(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(time) &&
    new Date(time).toISOString().startsWith(value)
    ? `${value}T23:59:59+02:00`
    : null;
}

const ATHENS = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Athens",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
/** Whole days from the day of `from` to the day `until`, as the calendar in Athens counts them. */
const daysTo = (until: string, from: number) =>
  Math.round(
    (Date.parse(`${until}T00:00:00Z`) -
      Date.parse(`${ATHENS.format(from)}T00:00:00Z`)) /
      DAY,
  );

/** Somebody else's words, as plain text on one line. */
export function plainReason(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, (one) => (/\s/.test(one) ? " " : ""))
    .replace(/\S+@\S+/g, "[…]")
    .replace(
      /\S*:\/\/\S*|\bwww\.\S+|\b[\w-]+(\.[\w-]+)*\.[a-z]{2,}\/\S*/gi,
      "[…]",
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, LIMITS.reason);
}

/** An id as an eye takes it in: l, 1 and I alike, 0 and O, rn and m, with or without a line. */
const lookOf = (id: string) =>
  id
    .replace(/I/g, "l")
    .toLowerCase()
    .replace(/[-_]/g, "")
    .replace(/[1i]/g, "l")
    .replace(/0/g, "o")
    .replace(/rn/g, "m")
    .replace(/vv/g, "w");

/** Whether two ids are one letter apart: one more, one other, or two that changed places. */
function oneApart(a: string, b: string): boolean {
  let start = 0;
  while (start < a.length && a[start] === b[start]) start += 1;
  const restA = a.slice(start);
  const restB = b.slice(start);
  return (
    restA.slice(1) === restB ||
    restA === restB.slice(1) ||
    restA.slice(1) === restB.slice(1) ||
    (restA[0] === restB[1] &&
      restA[1] === restB[0] &&
      restA.slice(2) === restB.slice(2))
  );
}

/** Whether a person could take one customer's id for the other's. */
export function looksLike(a: string, b: string): boolean {
  if (a === b) return false;
  return (
    lookOf(a) === lookOf(b) ||
    (Math.min(a.length, b.length) >= 5 &&
      oneApart(a.toLowerCase(), b.toLowerCase()))
  );
}

type Asked = {
  /** The link's own values, as they came: the form sends them again and they are checked again. */
  given: Record<string, string>;
  customerId: string;
  why: string;
};

const NAMES = [
  "do",
  "customer",
  "plan",
  "people",
  "employees",
  "count",
  "until",
];

function askedIn(values: URLSearchParams): Asked {
  const given: Record<string, string> = {};
  for (const name of NAMES) {
    const value = values.get(name)?.trim();
    if (value) given[name] = value.slice(0, 80);
  }
  return {
    given,
    customerId: given.customer ?? "",
    why: plainReason(values.get("why") ?? ""),
  };
}

/**
 * How long a request without a clear answer holds back the next one for its customer. blackark.uk takes a
 * signed request for 5 minutes, so after this a late one is refused there.
 */
const NO_ANSWER_MS = 10 * 60_000;

const KINDS = ["extend", "issue", "free-sub-profiles"];

type Plan = {
  action: keyof typeof ACTION_HANDLERS;
  target: string;
  /** What the action's own form would send. */
  form: Record<string, string>;
  until: string;
  /** By how many days a licence gets longer, and whether a key is signed for it. */
  days: number;
  signs: number;
  /** Names of what changes, as it is now and as it would be, for the page. */
  title: string;
  rows: [string, string, string][];
  /** For the line that the person sends back: always English. */
  done: string;
};

/** What the link asks for, against the customer as they are now; or why the board does not offer it. */
function planOf(
  asked: Asked,
  detail: CustomerDetail,
  known: boolean,
  lang: Lang,
  now: number,
): Plan | { no: string } {
  const l = lang;
  const { given } = asked;
  const no = (text: string) => ({ no: text });
  const outside = no(t(l, "The request is outside what a link may ask for."));
  const until = given.until ?? "";
  const end = dayEnd(until);
  const whole = (name: string) =>
    /^\d{1,3}$/.test(given[name] ?? "") ? Number(given[name]) : -1;
  if (!KINDS.includes(given.do ?? ""))
    return no(t(l, "A link cannot ask for this change."));
  if (!end || Date.parse(end) <= now)
    return no(t(l, "The end date is not a day in the future."));
  const none = "–";
  const endNow = (iso: string | null | undefined) =>
    iso ? when(l, iso) : none;
  const tooFar = no(
    t(l, "A link may give at most {n} days more.", { n: LIMITS.days }),
  );

  if (given.do === "extend") {
    const open = detail.licences.filter(
      (one) =>
        one.status === "active" &&
        one.held === 0 &&
        !one.subscriptionId.startsWith("sub_"),
    );
    const one = open[0];
    if (!one || open.length > 1)
      return no(
        t(
          l,
          "This customer has no licence, or more than one, that was given by hand. A paid licence follows its payments.",
        ),
      );
    const current = one.periodEnd ? Date.parse(one.periodEnd) : Number.NaN;
    if (Number.isNaN(current)) return outside;
    if (Date.parse(end) <= current || daysTo(until, current) < 1)
      return no(t(l, "The licence already runs to that day or longer."));
    const days = daysTo(until, Math.max(current, now));
    if (days > LIMITS.days) return tooFar;
    return {
      action: "blackark.licence.extend",
      target: one.subscriptionId,
      form: { until },
      until,
      days,
      signs: 1,
      title: t(l, "Extend a licence"),
      rows: [
        [
          t(l, "Licence"),
          `${one.plan ?? "?"} ${one.maxAgents ?? ""} · ${one.subscriptionId}`,
          t(l, "the same"),
        ],
        [t(l, "Until"), endNow(one.periodEnd), endNow(end)],
      ],
      done: `licence extended to ${until}`,
    };
  }

  const days = daysTo(until, now);
  if (days > LIMITS.days) return tooFar;
  if (given.do === "issue") {
    const people = whole("people");
    const employees = given.employees ? whole("employees") : null;
    const small =
      given.plan === "agent"
        ? people === 1 && employees === null
        : given.plan === "team" &&
          people >= 1 &&
          people <= LIMITS.people &&
          (LIMITS.employees as readonly (number | null)[]).includes(employees);
    if (!small) return outside;
    if (!known)
      return no(
        t(l, "This customer is not on the board yet. Check the customer id."),
      );
    if (detail.licences.some((one) => one.status !== "canceled"))
      return no(t(l, "This customer already has a licence. Ask to extend it."));
    const what =
      given.plan === "agent"
        ? "Ark Agent"
        : `Ark Team ${employees}, ${people} ${people === 1 ? "person" : "people"}`;
    return {
      action: "blackark.licence.issue",
      target: "",
      form: {
        plan: given.plan as string,
        seats: String(people),
        ...(employees ? { maxAgents: String(employees) } : {}),
        until,
      },
      until,
      days,
      signs: 1,
      title: t(l, "Issue a licence"),
      rows: [
        [t(l, "Plan"), none, given.plan === "agent" ? "Ark Agent" : "Ark Team"],
        [t(l, "People"), none, String(people)],
        [
          t(l, "Digital employees per person"),
          none,
          employees === null ? "1" : String(employees),
        ],
        [t(l, "Phone add-on"), none, t(l, "no")],
        [t(l, "Until"), none, endNow(end)],
      ],
      done: `licence issued (${what}) until ${until}`,
    };
  }

  const count = whole("count");
  if (count < 1 || count > LIMITS.subProfiles) return outside;
  if (!known)
    return no(
      t(l, "This customer is not on the board yet. Check the customer id."),
    );
  const set = detail.subprofiles.freeSetHere;
  const runs = set && (!set.until || Date.parse(set.until) > now) ? set : null;
  const last = runs?.until ? Date.parse(runs.until) : Number.POSITIVE_INFINITY;
  if (
    runs &&
    (count < runs.count ||
      Date.parse(end) < last ||
      (count === runs.count && Date.parse(end) <= last))
  )
    return no(
      t(
        l,
        "The customer already has this many free sub-profiles, for as long or longer.",
      ),
    );
  return {
    action: "blackark.subprofiles.free",
    target: "",
    form: { count: String(count), until },
    until,
    days: 0,
    signs: 0,
    title: t(l, "Free sub-profiles"),
    rows: [
      [t(l, "Free sub-profiles"), String(runs?.count ?? 0), String(count)],
      [t(l, "Until"), endNow(runs?.until), endNow(end)],
    ],
    done: `${count} free sub-profile${count === 1 ? "" : "s"} until ${until}`,
  };
}

const sha = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
/** What the page showed of the customer. */
const seenOf = (detail: CustomerDetail) =>
  sha([
    detail.customerId,
    detail.licences.map((one) => [
      one.subscriptionId,
      one.status,
      one.held,
      one.periodEnd,
      one.plan,
      one.seats,
      one.maxAgents,
      one.addons,
    ]),
    detail.subprofiles.freeSetHere,
  ]);
/** What the passkey's answer is for: this form, these values, this customer as shown. */
const digestOf = (once: string, seen: string, asked: Asked) =>
  sha([once, seen, NAMES.map((name) => asked.given[name] ?? ""), asked.why]);

type Row = {
  id: string;
  at: number;
  approver: string;
  customer_id: string;
  what: string;
  summary: string;
  why: string;
  state: "running" | "done" | "refused" | "unclear";
  answer: string | null;
};

const approverSetting = (accountId: number) => `request-approver:${accountId}`;
const NAMED =
  "EXISTS (SELECT 1 FROM board_settings WHERE name = ? AND value = 'on')";

const RECENT = 7 * DAY;
const ENDED_NOW = "state <> 'refused'";
const NOT_READY =
  "Request links are not ready: run the schema step first (README, Request links).";

export type RequestLinkOptions = {
  sql: Sql;
  detailOf(
    customerId: string,
    actor: string,
  ): Promise<CustomerDetail | { error: string }>;
  run(
    action: Plan["action"],
    input: {
      form: URLSearchParams;
      customerId: string;
      target: string;
      actor: string;
    },
  ): Promise<Result>;
  /** Whether an error says that nothing was done; any other one may hide that it was. */
  surelyNotDone(message: string): boolean;
};

export function requestLinks(options: RequestLinkOptions) {
  const { sql } = options;

  const ready = async () =>
    (await untilTable(
      sql
        .all("SELECT 1 FROM link_requests LIMIT 1")
        .then(() => sql.all("SELECT 1 FROM board_settings LIMIT 1")),
      null,
    )) !== null;

  async function named(accountId: number): Promise<boolean> {
    return (
      (await sql.first(
        `SELECT 1 AS yes WHERE ${NAMED}`,
        approverSetting(accountId),
      )) !== null
    );
  }

  /** The limit a request would pass now, in words, or null. The same limits are in `take`. */
  async function limit(
    lang: Lang,
    plan: Plan,
    customerId: string,
    now: number,
  ): Promise<string | null> {
    const used = await sql.first<{ days: number }>(
      `SELECT COALESCE(SUM(days), 0) AS days FROM link_requests WHERE customer_id = ? AND at > ? AND ${ENDED_NOW}`,
      customerId,
      now - LIMITS.windowDays * DAY,
    );
    if (plan.days > 0 && (used?.days ?? 0) + plan.days > LIMITS.daysInWindow)
      return t(
        lang,
        "Links may make this customer's licence longer by {a} days in {b}, and {c} are used.",
        {
          a: LIMITS.daysInWindow,
          b: LIMITS.windowDays,
          c: used?.days ?? 0,
        },
      );
    const signed = await sql.first<{ n: number }>(
      `SELECT COALESCE(SUM(signs), 0) AS n FROM link_requests WHERE at > ? AND ${ENDED_NOW}`,
      now - DAY,
    );
    if (plan.signs > 0 && (signed?.n ?? 0) + plan.signs > LIMITS.signsPerDay)
      return t(
        lang,
        "Links may give or extend two licences a day, and two were done.",
      );
    return null;
  }

  /** Makes the request's one row, within every limit, or none. */
  async function take(
    context: Context,
    once: string,
    asked: Asked,
    plan: Plan,
  ): Promise<boolean> {
    const { now } = context;
    const { account } = context.session;
    const made = await sql.run(
      `INSERT OR IGNORE INTO link_requests (id, at, approver, customer_id, what, until, days, signs, summary, why, state)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running'
       WHERE ${NAMED}
         AND NOT EXISTS (SELECT 1 FROM link_requests WHERE customer_id = ? AND state IN ('running', 'unclear') AND at > ?)
         AND (? = 0 OR ? + (SELECT COALESCE(SUM(days), 0) FROM link_requests WHERE customer_id = ? AND at > ? AND ${ENDED_NOW}) <= ?)
         AND (? = 0 OR ? + (SELECT COALESCE(SUM(signs), 0) FROM link_requests WHERE at > ? AND ${ENDED_NOW}) <= ?)`,
      once,
      now,
      account.username,
      asked.customerId,
      plan.action,
      plan.until,
      plan.days,
      plan.signs,
      plan.done,
      asked.why,
      approverSetting(account.id),
      asked.customerId,
      now - NO_ANSWER_MS,
      plan.days,
      plan.days,
      asked.customerId,
      now - LIMITS.windowDays * DAY,
      LIMITS.daysInWindow,
      plan.signs,
      plan.signs,
      now - DAY,
      LIMITS.signsPerDay,
    );
    return made.changes === 1;
  }

  /** Whether there is such a customer at all: blackark.uk answers for any id. */
  async function onTheBoard(
    context: Context,
    detail: CustomerDetail,
  ): Promise<boolean> {
    if (detail.licences.length > 0 || detail.trials.length > 0) return true;
    return (await customersOf(context)).some(
      (row) => row.customerId === detail.customerId,
    );
  }

  async function customersOf(context: Context) {
    const { value } = await context.snapshot<CheckinExport>("checkins");
    return value ? customerRows(value, context.now) : [];
  }

  const customerPage = (customerId: string) =>
    CUSTOMER_ID.test(customerId)
      ? `/customers/${encodeURIComponent(customerId)}/manage`
      : "/customers";

  async function show(
    context: Context,
    asked: Asked,
    said: { error?: string; status?: number } = {},
  ): Promise<Response> {
    const { lang: l, frame, now, session } = context;
    const page = (body: Html, status = said.status ?? 200) =>
      respond(
        pages.layout(
          frame,
          t(l, "Request for approval"),
          html`${said.error ? html`<p class="error" role="alert">${said.error}</p>` : ""}${body}`,
        ),
        status,
      );
    const reason = (table?: Html) => html`<h2>${t(l, "The reason given")}</h2>
<p class="muted">${t(l, "Most likely written by an AI: check it.")} ${table ?? ""}</p>
<blockquote>${asked.why || t(l, "No reason was given.")}</blockquote>`;
    const byHand = html`<p><a class="button" href="${customerPage(asked.customerId)}">${t(l, "Open the customer's page")}</a></p>`;
    let facts = html`<p>${t(l, "Customer")}: <strong>${asked.customerId || "–"}</strong></p>`;
    const cannot = (text: string) =>
      page(
        html`${facts}
<p class="error" role="alert">${text}</p>
<p>${t(l, "Nothing was changed. If you want this change, make it on the customer's page.")}</p>
${byHand}${reason()}`,
      );
    if (!CUSTOMER_ID.test(asked.customerId))
      return cannot(t(l, "The customer id is not valid."));
    const detail = await options.detailOf(
      asked.customerId,
      session.account.username,
    );
    if ("error" in detail)
      return cannot(
        `${t(l, "blackark.uk could not be read")}: ${detail.error}`,
      );
    const rows = await customersOf(context);
    const row = rows.find((one) => one.customerId === asked.customerId);
    const alike = rows
      .map((one) => one.customerId)
      .filter((id) => looksLike(id, asked.customerId))
      .slice(0, 3);
    const ended = detail.licences.filter(
      (one) => one.status === "canceled",
    ).length;
    facts = html`<p>${t(l, "Customer")}: <strong>${asked.customerId}</strong></p>
<p class="muted">${t(l, "Last heard from")}: ${row?.lastSeen ? when(l, row.lastSeen) : "–"} · ${t(l, "Version")}: ${row?.version ?? "–"} · ${t(l, "Earlier licences that ended or were stopped")}: ${ended}</p>
${alike.length ? html`<p class="error" role="alert">${t(l, "Another customer has nearly the same id. Check that this is the right one:")} ${alike.join(", ")}</p>` : ""}`;

    const plan = planOf(
      asked,
      detail,
      await onTheBoard(context, detail),
      l,
      now,
    );
    if ("no" in plan) return cannot(plan.no);
    const over = await limit(l, plan, asked.customerId, now);
    if (over) return cannot(over);

    const before = await sql.all<Row>(
      "SELECT * FROM link_requests WHERE customer_id = ? AND at > ? ORDER BY at DESC LIMIT 5",
      asked.customerId,
      now - RECENT,
    );
    const once = randomBytes(16).toString("hex");
    const seen = seenOf(detail);
    const mode = context.proof.mode;
    const form = (await named(session.account.id))
      ? html`<form method="post" action="/request" class="stack"${mode === "passkey" ? html` data-passkey="/request/options?of=${digestOf(once, seen, asked)}" data-ceremony="sign-in"` : ""}>
<input type="hidden" name="csrf" value="${frame.csrf ?? ""}">
<input type="hidden" name="once" value="${once}">
<input type="hidden" name="seen" value="${seen}">
${Object.entries(asked.given).map(([name, value]) => html`<input type="hidden" name="${name}" value="${value}">`)}
<input type="hidden" name="why" value="${asked.why}">
${pages.proofFields(l, mode)}
<button type="submit">${mode === "passkey" ? t(l, "Approve with a passkey") : t(l, "Approve")}</button>
<a href="${customerPage(asked.customerId)}">${t(l, "Do not approve: open the customer's page")}</a>
</form>
${mode === "passkey" ? html`<script src="/webauthn.js" defer></script>` : ""}`
      : html`<p class="error" role="alert">${t(l, "You are not named to approve requests. An owner names people on the Requests page.")}</p>
<p><a href="/requests">${t(l, "Requests")}</a></p>`;
    return page(html`${facts}
<h2>${plan.title}</h2>
${before.some((one) => one.state === "unclear" || one.state === "running") ? html`<p class="error" role="alert">${t(l, "The last request for this customer had no clear answer: look at the customer before you approve another.")}</p>` : ""}
<div class="wrap"><table><thead><tr><th></th><th>${t(l, "Now")}</th><th>${t(l, "After")}</th></tr></thead><tbody>
${plan.rows.map(([name, was, will]) => html`<tr><th scope="row">${name}</th><td>${was}</td><td><strong>${will}</strong></td></tr>`)}
</tbody></table></div>
${reason(html`${t(l, "The table above is the board's own.")}`)}
${before.length ? html`<h2>${t(l, "Requests for this customer in the last 7 days")}</h2><ul>${before.map((one) => html`<li>${when(l, new Date(one.at).toISOString())} · ${one.summary} · ${stateName(l, one.state)}</li>`)}</ul>` : ""}
${form}`);
  }

  async function approve(context: Context): Promise<Response> {
    const { lang: l, session } = context;
    const { account } = session;
    const form = context.form ?? new URLSearchParams();
    const asked = askedIn(form);
    const once = form.get("once") ?? "";
    const seen = form.get("seen") ?? "";
    const refuse = async (error: string, status: number, why: string) => {
      await context.audit(
        "request.approve",
        `customer:${asked.customerId}`,
        "refused",
        why,
      );
      return show(context, asked, { error, status });
    };
    if (!(await named(account.id)))
      return refuse(
        t(
          l,
          "You are not named to approve requests. An owner names people on the Requests page.",
        ),
        403,
        "not named",
      );
    if (!/^[0-9a-f]{32}$/.test(once) || !CUSTOMER_ID.test(asked.customerId))
      return refuse(
        t(l, "This form is old: open the page again."),
        400,
        "form",
      );
    const result = `/requests/${once}`;
    const wrong = await context.proof.check(digestOf(once, seen, asked));
    if (wrong) return refuse(wrong.error, wrong.status, "proof");
    // The same form pressed again: its result, whatever that is by now.
    if (await sql.first("SELECT 1 FROM link_requests WHERE id = ?", once))
      return redirect(result);
    const detail = await options.detailOf(asked.customerId, account.username);
    if ("error" in detail) return refuse(detail.error, 502, "customer");
    const changed = () =>
      refuse(
        t(
          l,
          "The customer has changed since you opened this page. Nothing was done. Look again, and approve again if it is still right.",
        ),
        409,
        "changed since shown",
      );
    if (seenOf(detail) !== seen) return changed();
    const plan = planOf(
      asked,
      detail,
      await onTheBoard(context, detail),
      l,
      context.now,
    );
    if ("no" in plan) return refuse(plan.no, 409, "limits");
    if (!(await take(context, once, asked, plan)))
      return refuse(
        (await limit(l, plan, asked.customerId, context.now)) ??
          t(
            l,
            "Another request for this customer has no answer yet. Nothing was done with this one. Look at the customer, and try again in 10 minutes.",
          ),
        409,
        "limits or another request",
      );
    // The row is there, so no other request for this customer runs now. One may have run since the customer
    // was read above, so they are read once more: what is done is what the page showed, or nothing.
    const again = await options.detailOf(asked.customerId, account.username);
    if ("error" in again || seenOf(again) !== seen) {
      await sql.run(
        "UPDATE link_requests SET state = 'refused', answer = ? WHERE id = ?",
        "The customer changed or could not be read. Nothing was done.",
        once,
      );
      return "error" in again
        ? refuse(again.error, 502, "customer")
        : changed();
    }
    const target = plan.target
      ? `licence:${plan.target}`
      : `customer:${asked.customerId}`;
    await context.audit(
      `manage.${plan.action}.asked`,
      target,
      "ok",
      `request link ${once}: ${plan.done}`,
    );
    let state: Row["state"];
    let answer: string;
    try {
      const done = await options.run(plan.action, {
        form: new URLSearchParams(plan.form),
        customerId: asked.customerId,
        target: plan.target,
        actor: account.username,
      });
      state = done.ok ? "done" : "refused";
      answer = done.ok ? done.message : done.error;
    } catch (error) {
      answer = (error as Error).message;
      state = options.surelyNotDone(answer) ? "refused" : "unclear";
    }
    await sql.run(
      "UPDATE link_requests SET state = ?, answer = ? WHERE id = ?",
      state,
      answer.slice(0, 300),
      once,
    );
    await context.audit(
      `manage.${plan.action}`,
      target,
      state === "done" ? "ok" : "refused",
      `request link ${once}: ${answer}`.slice(0, 300),
    );
    return redirect(result);
  }

  const stateName = (l: Lang, state: Row["state"]) =>
    ({
      running: t(l, "no answer yet"),
      done: t(l, "done"),
      refused: t(l, "not done"),
      unclear: t(l, "unclear: look first"),
    })[state];

  /** The line for whoever asked, always in English. */
  const proofLine = (one: Row) =>
    `${{ done: "Done", refused: "Not done", unclear: "Unclear, being checked", running: "No answer yet" }[one.state]}: ${one.customer_id}, ${one.summary}. ${one.state === "done" ? "Approved" : "Pressed"} by ${one.approver}, ${when("en", new Date(one.at).toISOString())}.`;

  async function resultPage(context: Context, id: string): Promise<Response> {
    const { lang: l, frame } = context;
    const one = await sql.first<Row>(
      "SELECT * FROM link_requests WHERE id = ?",
      id,
    );
    if (!one)
      return respond(
        pages.messagePage(
          frame,
          t(l, "Requests"),
          t(l, "There is no such request."),
        ),
        404,
      );
    const unsure = one.state === "unclear" || one.state === "running";
    return respond(
      pages.layout(
        frame,
        t(l, "Request for approval"),
        html`${unsure ? html`<p class="error" role="alert">${t(l, "There is no clear answer. It may have been done: look at the customer before you do anything again.")}</p>` : one.state === "refused" ? html`<p class="error" role="alert">${one.answer ?? ""}</p>` : html`<p class="info" role="status">${one.answer ?? ""}</p>`}
<h2>${t(l, "Copy this line to whoever asked")}</h2>
<blockquote>${proofLine(one)}</blockquote>
<p><a class="button" href="${customerPage(one.customer_id)}">${t(l, "Open the customer's page")}</a> <a href="/requests">${t(l, "Requests")}</a></p>`,
      ),
    );
  }

  async function listPage(
    context: Context,
    error?: string,
    status = 200,
  ): Promise<Response> {
    const { lang: l, frame, session } = context;
    const { role } = session.account;
    const rows = await sql.all<Row>(
      "SELECT * FROM link_requests ORDER BY at DESC LIMIT 50",
    );
    const people = (
      await sql.all<{
        id: number;
        username: string;
        role: Parameters<typeof can>[0];
        named: number;
      }>(
        "SELECT a.id, a.username, a.role, EXISTS (SELECT 1 FROM board_settings s WHERE s.name = 'request-approver:' || a.id AND s.value = 'on') AS named FROM accounts a WHERE a.status = 'active' ORDER BY a.username",
      )
    ).filter((one) => can(one.role, "manage"));
    const button = (username: string, value: "on" | "off", text: string) =>
      html`<form method="post" action="/requests" class="inline"><input type="hidden" name="csrf" value="${frame.csrf ?? ""}"><input type="hidden" name="username" value="${username}"><button class="ghost" name="value" value="${value}">${text}</button></form>`;
    return respond(
      pages.layout(
        frame,
        t(l, "Requests"),
        html`${error ? html`<p class="error" role="alert">${error}</p>` : ""}
<p>${t(l, "Somebody without access to this board asks for a change with a link. A person named here opens it, signs in and approves it with their passkey. The board then does it once.")}</p>
<h2>${t(l, "Who may approve")}</h2>
<p class="muted">${t(l, "Name only people whose passkey is on their own device. While nobody is named, no request can be approved.")}</p>
<div class="wrap"><table><thead><tr><th>${t(l, "Account")}</th><th>${t(l, "May approve")}</th><th></th></tr></thead><tbody>
${people.map((one) => html`<tr><td>${one.username} · ${pages.roleName(l, one.role)}</td><td>${one.named ? t(l, "yes") : t(l, "no")}</td><td>${one.named ? button(one.username, "off", t(l, "Switch off")) : role === "owner" ? button(one.username, "on", t(l, "Name to approve")) : ""}</td></tr>`)}
</tbody></table></div>
<h2>${t(l, "Approved from links")}</h2>
<div class="wrap"><table><thead><tr><th>${t(l, "Time")}</th><th>${t(l, "Customer")}</th><th>${t(l, "Change")}</th><th>${t(l, "By")}</th><th>${t(l, "Result")}</th></tr></thead><tbody>
${rows.length === 0 ? html`<tr><td colspan="5" class="muted">${t(l, "None")}</td></tr>` : ""}
${rows.map((one) => html`<tr><td><a href="/requests/${one.id}">${when(l, new Date(one.at).toISOString())}</a></td><td>${one.customer_id}</td><td>${one.summary}</td><td>${one.approver}</td><td>${stateName(l, one.state)}</td></tr>`)}
</tbody></table></div>`,
      ),
      status,
    );
  }

  async function name(context: Context): Promise<Response> {
    const { lang: l, session, now } = context;
    const form = context.form ?? new URLSearchParams();
    const value = form.get("value");
    if (value !== "on" && value !== "off") return respond("", 400);
    // To cut it off does not wait for an owner; to give it does.
    if (value === "on" && session.account.role !== "owner")
      return context.refuse();
    const account = await sql.first<{
      id: number;
      username: string;
      role: Parameters<typeof can>[0];
    }>(
      "SELECT id, username, role FROM accounts WHERE username = ? AND status = 'active'",
      form.get("username") ?? "",
    );
    if (!account || (value === "on" && !can(account.role, "manage")))
      return listPage(
        context,
        t(l, "Only an active owner or administrator can be named."),
        400,
      );
    await sql.run(
      "INSERT INTO board_settings (name, value, changed_at, changed_by) VALUES (?, ?, ?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value, changed_at = excluded.changed_at, changed_by = excluded.changed_by",
      approverSetting(account.id),
      value,
      now,
      session.account.username,
    );
    await context.audit(
      "setting.change",
      `setting:request-approver:${account.username}`,
      "ok",
      value,
    );
    return redirect("/requests");
  }

  return async function handle(context: Context): Promise<Response | null> {
    const { url, request, session, lang: l, frame } = context;
    const path = url.pathname;
    const method = request.method;
    const result = /^\/requests\/([0-9a-f]{32})$/.exec(path)?.[1];
    if (
      path !== "/request" &&
      path !== "/request/options" &&
      path !== "/requests" &&
      !result
    )
      return null;
    if (!can(session.account.role, "manage")) return context.refuse();
    if (!(await ready()))
      return respond(
        pages.messagePage(frame, t(l, "Requests"), t(l, NOT_READY)),
        503,
      );
    if (path === "/request/options") {
      const of = url.searchParams.get("of") ?? "";
      return method === "POST" && /^[0-9a-f]{64}$/.test(of)
        ? context.proof.options(of)
        : respond("", 405);
    }
    if (path === "/request") {
      if (method === "POST") return approve(context);
      const asked = askedIn(url.searchParams);
      // The log is for good, so it has no word of the reason: that stays in `link_requests`.
      await context.audit(
        "view",
        `request:${CUSTOMER_ID.test(asked.customerId) ? asked.customerId : "?"}`,
        "ok",
        KINDS.includes(asked.given.do ?? "")
          ? asked.given.do
          : "another change",
      );
      return show(context, asked);
    }
    if (method === "POST") return result ? respond("", 405) : name(context);
    await context.audit("view", path.slice(1));
    return result ? resultPage(context, result) : listPage(context);
  };
}
