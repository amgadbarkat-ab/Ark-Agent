/**
 * The board's pages, rendered on the server. Every value goes through `html`, which escapes it.
 * Words go through `t`, which gives the Greek when the page is in Greek.
 */
import type { Account } from "./accounts";
import type { AuditRow } from "./audit";
import { type Html, html } from "./html";
import { type Lang, money, t, when } from "./i18n";
import type { OpenWork } from "./open-work";
import { can } from "./roles";
import type { Snapshot } from "./snapshots";
import {
  CARRIERS,
  type CheckinExport,
  type Health,
  type Install,
  type RelayLine,
  type SignerRecord,
  type WorkItem,
} from "./sources";
import type { Role } from "./store";
import type { BillingSnapshot, StripeSubscription } from "./stripe";
import type { CustomerRow, Overview, TimelineEvent } from "./summary";

export type Frame = {
  /** The page brings itself up to date (refresh.js). */
  refreshes?: boolean;
  lang: Lang;
  path: string;
  account: Account | null;
  csrf: string | null;
  /** Whether support cases (milestone 2) are switched on, for the menu. */
  cases?: boolean;
};

function langSwitch(frame: Frame): Html {
  const other = frame.lang === "el" ? "en" : "el";
  const label = frame.lang === "el" ? "English" : "Ελληνικά";
  return html`<a class="lang" href="/lang?to=${other}&amp;back=${encodeURIComponent(frame.path)}" lang="${other}">${label}</a>`;
}

export function roleName(lang: Lang, role: Role | string): string {
  const names: Record<string, string> = {
    owner: "Owner",
    admin: "Admin",
    support: "Support",
    "read-only": "Read-only",
  };
  return t(lang, names[role] ?? role);
}

function nav(frame: Frame): Html {
  const account = frame.account;
  if (!account) return html``;
  const links: Array<[string, string, boolean]> = [
    ["/", "Overview", true],
    ["/customers", "Customers", true],
    [
      "/cases",
      "Cases",
      frame.cases === true && can(account.role, "cases.read"),
    ],
    [
      "/livechat",
      "Live chat",
      frame.cases === true && can(account.role, "cases.read"),
    ],
    [
      "/training",
      "Training",
      frame.cases === true && can(account.role, "cases.read"),
    ],
    ["/billing", "Billing", true],
    ["/numbers", "Phone numbers", true],
    ["/servers", "Private servers", true],
    ["/services", "Services", true],
    ["/issues", "Issues and fixes", true],
    ["/audit", "Audit log", can(account.role, "audit.read")],
    ["/accounts", "Accounts", can(account.role, "accounts.manage")],
    // An administrator finds the support assistant's switch-off there, and no key.
    ["/requests", "Requests", can(account.role, "manage")],
    ["/keys", "Keys", account.role === "owner" || account.role === "admin"],
  ];
  return html`<nav>${links
    .filter(([, , shown]) => shown)
    .map(([href, label]) => {
      const current =
        href === "/" ? frame.path === "/" : frame.path.startsWith(href);
      return html`<a href="${href}"${current ? html` aria-current="page"` : ""}>${t(frame.lang, label)}</a>`;
    })}</nav>`;
}

function signOut(frame: Frame): Html {
  const account = frame.account;
  if (!account) return html``;
  return html`<form method="post" action="/logout" class="signout">
    <input type="hidden" name="csrf" value="${frame.csrf ?? ""}">
    <span>${account.username} · ${roleName(frame.lang, account.role)}</span>
    <button type="submit" class="ghost">${t(frame.lang, "Sign out")}</button>
  </form>`;
}

/** The company's tile, as blackark.uk draws it in its header (brand/mark.svg), inline: no request. */
const MARK = html`<svg viewBox="0 0 160 160" width="28" height="28" aria-hidden="true" focusable="false"><rect width="160" height="160" rx="28" fill="#FF7A1A"/><rect x="34" y="88" width="26" height="42" rx="6" fill="#1A0B03"/><rect x="67" y="64" width="26" height="66" rx="6" fill="#1A0B03"/><rect x="100" y="34" width="26" height="96" rx="6" fill="#1A0B03"/></svg>`;

export function layout(frame: Frame, title: string, body: Html): string {
  return `<!doctype html>${html`<html lang="${frame.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#070504">
<title>${title} · ${t(frame.lang, "BlackArk Control Board")}</title>
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
<link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<link rel="stylesheet" href="/board.css">
</head>
<body>
<header><div class="bar"><a class="brand" href="/">${MARK}<span>${t(frame.lang, "BlackArk Control Board")}</span></a>${nav(frame)}<div class="tools">${langSwitch(frame)}${signOut(frame)}</div></div></header>
<main>
<h1>${title}</h1>
${body}
</main>
${frame.refreshes && frame.account ? html`<script src="/refresh.js" defer></script>` : ""}
</body>
</html>`}`;
}

function notice(
  text: string | null | undefined,
  kind: "error" | "info" = "error",
): Html {
  return text
    ? html`<p class="${kind}" role="${kind === "error" ? "alert" : "status"}">${text}</p>`
    : html``;
}

/** The banner when a source failed and the page shows its last good answer, or nothing. */
export function staleBanner(
  lang: Lang,
  fetchedAt: number | null,
  error?: string,
): Html {
  if (!error) return html``;
  return fetchedAt
    ? html`<p class="error" role="alert">${t(lang, "Could not refresh. Showing data from {time}.", { time: when(lang, new Date(fetchedAt).toISOString()) })}</p>`
    : html`<p class="error" role="alert">${t(lang, "The check-in service could not be reached.")}</p>`;
}

/** The warning when the check-in data is more than a day old (summary.ts), or nothing. */
export function ageWarning(
  lang: Lang,
  updatedAt: number | null,
  stale: boolean,
): Html {
  if (!stale || updatedAt === null) return html``;
  return html`<p class="error" role="alert">${t(lang, "The check-in data is more than a day old: last updated {time}.", { time: when(lang, new Date(updatedAt).toISOString()) })}</p>`;
}

/** The warning when payment work at blackark.uk stopped half-way, or nothing. */
export function unfinishedWarning(
  lang: Lang,
  open: CheckinExport["unfinished"],
): Html {
  const events = open?.stripeEvents ?? 0;
  const topups = open?.topups ?? 0;
  return html`${events > 0 ? html`<p class="error" role="alert">${t(lang, "Payment messages from Stripe that stopped half-way: {count}. Look for failed webhook events in Stripe and send them again.", { count: String(events) })}</p>` : ""}${topups > 0 ? html`<p class="error" role="alert">${t(lang, "Automatic phone top-ups that stopped half-way: {count}. Look at the customer's invoices in Stripe before you add any credit by hand.", { count: String(topups) })}</p>` : ""}`;
}

/** The warning when blackark.uk could not send its own emails in the last 24 hours, or nothing. */
export function mailWarning(
  lang: Lang,
  failures: CheckinExport["mailFailures"],
): Html {
  const notSent = failures?.notSent ?? 0;
  const unclear = failures?.unclear ?? 0;
  const address = failures?.address ?? 0;
  const limit = failures?.limit ?? 0;
  return html`${notSent > 0 ? html`<p class="error" role="alert">${t(lang, "Emails not sent today: {count} (trial codes, password codes or low phone balance, last 24 hours). Check the settings and the secret blackark.uk sends its emails with.", { count: String(notSent) })}</p>` : ""}${limit > 0 ? html`<p class="error" role="alert">${t(lang, "blackark.uk reached the most emails it may send today: {count} were not sent (20 a minute, 300 an hour and 1,500 a day, trial codes at most half; last 24 hours). See who asks for so many.", { count: String(limit) })}</p>` : ""}${unclear > 0 ? html`<p class="error" role="alert">${t(lang, "Emails with no clear answer today: {count} (last 24 hours). They may have arrived, so they are not sent again.", { count: String(unclear) })}</p>` : ""}${address > 0 ? html`<p class="muted">${t(lang, "Emails refused for their address today: {count} (last 24 hours). The address was most likely written wrong; the settings are not the cause.", { count: String(address) })}</p>` : ""}`;
}

// ---- Sign-in and setup -------------------------------------------------------------------------

export type FirstFactor = "access" | "passkey";

const PASSKEY_FIELDS = [
  "challengeId",
  "credentialId",
  "clientDataJSON",
  "authenticatorData",
  "signature",
  "attestationObject",
];

function passkeyFields(): Html {
  return html`${PASSKEY_FIELDS.map((name) => html`<input type="hidden" name="${name}" value="">`)}`;
}

function codeField(l: Lang): Html {
  return html`<label>${t(l, "Code from your authenticator app")}<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>`;
}

/**
 * Sign-in. With passkeys: the person's passkey (webauthn.js asks the browser for it as the form is
 * sent), then their TOTP code. Behind Access: Access already knows who it is; the TOTP code only.
 */
export function loginPage(
  frame: Frame,
  preCsrf: string,
  mode: FirstFactor,
  options: { error?: string; username?: string; back?: string | null } = {},
): string {
  const l = frame.lang;
  const passkey = mode === "passkey";
  return layout(
    frame,
    t(l, "Sign in"),
    html`${notice(options.error)}
${options.username ? html`<p>${t(l, "Account")}: <strong>${options.username}</strong></p>` : ""}
<form method="post" action="/login" class="stack"${passkey ? html` data-passkey="/login/options" data-ceremony="sign-in"` : ""}>
  <input type="hidden" name="csrf" value="${preCsrf}">
  ${options.back ? html`<input type="hidden" name="back" value="${options.back}">` : ""}
  ${passkey ? passkeyFields() : ""}
  ${codeField(l)}
  ${passkey ? html`<p class="error" data-passkey-status hidden>${t(l, "The passkey did not work. Try again.")}</p>` : ""}
  <button type="submit">${passkey ? t(l, "Sign in with a passkey") : t(l, "Sign in")}</button>
</form>
${passkey ? html`<script src="/webauthn.js" defer></script>` : ""}`,
  );
}

/** A request link opened from another website: the board's cookie comes with a click on this page only. */
export function openRequestPage(frame: Frame, link: string): string {
  return layout(
    frame,
    t(frame.lang, "A request for you"),
    html`<p>${t(frame.lang, "Somebody asks you to approve a change on this board. Nothing is changed by opening it.")}</p>
<p><a class="button" href="${link}">${t(frame.lang, "Open the request")}</a></p>`,
  );
}

/** What a form needs for `Context.proof`: the passkey's fields, or the code behind Access. */
export function proofFields(l: Lang, mode: FirstFactor): Html {
  return mode === "passkey"
    ? html`${passkeyFields()}<p class="error" data-passkey-status hidden>${t(l, "The passkey did not work. Try again.")}</p>`
    : codeField(l);
}

/** Before a sensitive action, when the last proof of who this is is more than 15 minutes old. */
export function confirmPage(
  frame: Frame,
  back: string,
  mode: FirstFactor,
  error?: string,
): string {
  const l = frame.lang;
  const passkey = mode === "passkey";
  return layout(
    frame,
    t(l, "Confirm it is you"),
    html`${notice(error)}
<p>${t(l, "This action needs a fresh check, because your last one is more than 15 minutes old. Nothing has been changed yet. After it you go back to the page, where you press the button again.")}</p>
<form method="post" action="/confirm?back=${encodeURIComponent(back)}" class="stack"${passkey ? html` data-passkey="/confirm/options" data-ceremony="sign-in"` : ""}>
  <input type="hidden" name="csrf" value="${frame.csrf ?? ""}">
  ${passkey ? passkeyFields() : codeField(l)}
  ${passkey ? html`<p class="error" data-passkey-status hidden>${t(l, "The passkey did not work. Try again.")}</p>` : ""}
  <button type="submit">${passkey ? t(l, "Confirm with a passkey") : t(l, "Confirm")}</button>
  <a href="${back}">${t(l, "Go back without doing it")}</a>
</form>
${passkey ? html`<script src="/webauthn.js" defer></script>` : ""}`,
  );
}

/**
 * Brings the page up to date once a minute while it is on screen. It waits while somebody types, has a
 * form changed, or has the keyboard inside the page, and while a list is open. When the session has
 * ended the page is loaded again, which leads to the sign-in: nothing stays on the screen.
 */
export const REFRESH_SCRIPT = `"use strict";
(() => {
  const main = document.querySelector("main");
  if (!main) return;
  let changed = false;
  let last = null;
  main.addEventListener("input", () => { changed = true; });
  setInterval(async () => {
    if (document.hidden || changed || main.contains(document.activeElement) || main.querySelector("details[open]") || String(getSelection())) return;
    try {
      const answer = await fetch(location.href, { headers: { "x-board-refresh": "1" }, credentials: "same-origin", redirect: "manual" });
      if (answer.type === "opaqueredirect" || answer.status === 401 || answer.status === 403) return location.reload();
      if (!answer.ok) return;
      const fresh = new DOMParser().parseFromString(await answer.text(), "text/html").querySelector("main");
      if (!fresh || changed || main.contains(document.activeElement)) return;
      if (fresh.innerHTML !== last) { last = fresh.innerHTML; main.replaceChildren(...fresh.childNodes); }
    } catch {}
  }, 60000);
})();
`;

export function setupPage(
  frame: Frame,
  preCsrf: string,
  details: {
    username: string;
    secret: string;
    uri: string;
    mode: FirstFactor;
    token: string;
    email: string | null;
  },
  error?: string,
): string {
  const l = frame.lang;
  const grouped = details.secret.match(/.{1,4}/g)?.join(" ") ?? details.secret;
  const passkey = details.mode === "passkey";
  return layout(
    frame,
    t(l, "Set up your account"),
    html`${notice(error)}
<p>${t(l, "Account")}: <strong>${details.username}</strong>${details.email ? html` · ${details.email}` : ""}</p>
<ol>
  <li>${t(l, "Add this key to your authenticator app (time-based, 6 digits, 30 seconds):")}<br><code class="secret">${grouped}</code><br><small><code>${details.uri}</code></small></li>
  <li>${passkey ? t(l, "Type the code your app shows now, then make a passkey for this board when your browser asks.") : t(l, "Type the code your app shows now. You sign in through Cloudflare Access with the email above.")}</li>
</ol>
<form method="post" class="stack"${passkey ? html` data-passkey="/setup/${details.token}/options" data-ceremony="register"` : ""}>
  <input type="hidden" name="csrf" value="${preCsrf}">
  ${passkey ? passkeyFields() : ""}
  ${codeField(l)}
  ${passkey ? html`<p class="error" data-passkey-status hidden>${t(l, "The passkey was not made. Try again.")}</p>` : ""}
  <button type="submit">${t(l, "Finish setup")}</button>
</form>
${passkey ? html`<script src="/webauthn.js" defer></script>` : ""}`,
  );
}

export function messagePage(frame: Frame, title: string, text: string): string {
  return layout(frame, title, html`<p>${text}</p>`);
}

// ---- Overview ----------------------------------------------------------------------------------

export type ServiceRow = {
  name: string;
  health: Health;
  /** When the board last had a good answer from it; null before the first. */
  updatedAt: number | null;
};

function lastUpdated(lang: Lang, at: number | null): string {
  return at === null ? "–" : when(lang, new Date(at).toISOString());
}

function serviceState(lang: Lang, health: Health): Html {
  if (health.up === null)
    return html`<span class="tag muted">${t(lang, "Not connected")}</span>`;
  return health.up
    ? html`<span class="tag ok">${t(lang, "Up")}</span>`
    : html`<span class="tag bad">${t(lang, "Down")}</span>`;
}

export function overviewPage(
  frame: Frame,
  numbers: Overview | null,
  services: ServiceRow[],
  banner: Html,
  failedPayments: number | null = null,
  /** Null for a board without cases. */
  open: OpenWork | null = null,
): string {
  const l = frame.lang;
  const tile = (
    label: string,
    value: number | string,
    href?: string,
    warn = false,
  ) =>
    html`<div class="tile${warn ? " warn" : ""}"><span class="n">${value}</span>${href ? html`<a href="${href}">${t(l, label)}</a>` : html`<span>${t(l, label)}</span>`}</div>`;
  const n = numbers;
  return layout(
    frame,
    t(l, "Overview"),
    html`${banner}${
      open
        ? html`
<h2>${t(l, "Support")}</h2>
<section class="tiles" aria-label="${t(l, "Support")}">
  ${tile("Open support cases", open.cases.open, "/cases", open.cases.open > 0)}
  ${tile("Open live chats", open.chats.open, "/livechat", open.chats.open > 0)}
</section>
<h2>${t(l, "Customers")}</h2>`
        : ""
    }
<section class="tiles" aria-label="${t(l, "Customers")}">
  ${
    n
      ? [
          tile("Installs", n.installs, "/customers"),
          tile("Customers", n.customers, "/customers"),
          tile("On trial", n.trial, "/customers?plan=trial"),
          tile("Paid", n.paid, "/customers?plan=paid"),
          tile(
            "Trial ends within 7 days",
            n.endingSoon,
            "/customers?plan=ending",
            n.endingSoon > 0,
          ),
          tile(
            "Installs silent for 2 days",
            n.silentInstalls,
            "/customers?plan=silent",
            n.silentInstalls > 0,
          ),
          tile(
            "Phone balances low",
            n.phoneLow,
            "/customers?plan=phone-low",
            n.phoneLow > 0,
          ),
          failedPayments === null
            ? ""
            : tile(
                "Failed payments",
                failedPayments,
                "/billing",
                failedPayments > 0,
              ),
        ]
      : html`<p>${t(l, "No check-in data yet.")}</p>`
  }
</section>
<h2>${t(l, "Services")}</h2>
<ul class="services">${services.map(
      (row) =>
        html`<li>${serviceState(l, row.health)} ${t(l, row.name)}${row.updatedAt === null ? "" : html` <span class="muted">· ${t(l, "Last updated")} ${lastUpdated(l, row.updatedAt)}</span>`}</li>`,
    )}</ul>`,
  );
}

// ---- Customers ---------------------------------------------------------------------------------

function planLabel(lang: Lang, row: CustomerRow): Html {
  if (row.plan === "paid")
    return html`<span class="tag ok">${t(lang, "Paid")}${row.planName ? html` · ${row.planName}` : ""}${row.addons.length ? html` + ${row.addons.join(", ")}` : ""}</span>`;
  if (row.plan === "trial")
    return html`<span class="tag">${t(lang, "Trial")}</span>`;
  return html`<span class="tag muted">${t(lang, "Trial ended")}</span>`;
}

function phoneLabel(lang: Lang, row: CustomerRow): Html {
  if (!row.phone) return html`<span class="muted">–</span>`;
  const state =
    row.phone.state === "ok" ? "" : row.phone.state === "low" ? "Low" : "Empty";
  return html`${money(lang, row.phone.balanceMils)}${state ? html` <span class="tag ${row.phone.state === "empty" ? "bad" : "warn"}">${t(lang, state)}</span>` : ""}`;
}

export const CUSTOMER_FILTERS = [
  "trial",
  "paid",
  "ended",
  "ending",
  "silent",
  "phone-low",
] as const;

export function filterCustomers(
  rows: CustomerRow[],
  filter: string | null,
): CustomerRow[] {
  switch (filter) {
    case "trial":
    case "paid":
    case "ended":
      return rows.filter((row) => row.plan === filter);
    case "ending":
      return rows.filter(
        (row) =>
          row.plan === "trial" && row.daysLeft !== null && row.daysLeft <= 7,
      );
    case "silent":
      return rows.filter((row) => row.silentInstalls > 0);
    case "phone-low":
      return rows.filter((row) => row.phone && row.phone.state !== "ok");
    default:
      return rows;
  }
}

export function customersPage(
  frame: Frame,
  rows: CustomerRow[],
  filter: string | null,
  banner: Html,
): string {
  const l = frame.lang;
  const filters: Array<[string | null, string]> = [
    [null, "All"],
    ["trial", "On trial"],
    ["paid", "Paid"],
    ["ended", "Trial ended"],
    ["ending", "Ending within 7 days"],
    ["silent", "Silent for 2 days"],
    ["phone-low", "Phone balance low"],
  ];
  return layout(
    frame,
    t(l, "Customers"),
    html`${banner}
<p class="filters">${filters.map(([value, label]) =>
      value === filter
        ? html`<strong>${t(l, label)}</strong> `
        : html`<a href="/customers${value ? `?plan=${value}` : ""}">${t(l, label)}</a> `,
    )}</p>
<div class="scroll"><table>
<thead><tr><th>${t(l, "Customer")}</th><th>${t(l, "Installs")}</th><th>${t(l, "Version")}</th><th>${t(l, "Plan")}</th><th>${t(l, "Days left")}</th><th>${t(l, "Phone balance")}</th><th>${t(l, "Last seen")}</th></tr></thead>
<tbody>${
      rows.length === 0
        ? html`<tr><td colspan="7">${t(l, "No customers.")}</td></tr>`
        : rows.map(
            (row) => html`<tr>
<td><a href="/customers/${encodeURIComponent(row.customerId)}">${row.customerId}</a>${row.severalInstalls ? html` <span class="tag warn">${t(l, "several installs")}</span>` : ""}</td>
<td>${row.installs.length}${row.silentInstalls ? html` <span class="tag warn">${t(l, "{n} silent", { n: row.silentInstalls })}</span>` : ""}</td>
<td>${row.version ?? "–"}</td>
<td>${planLabel(l, row)}</td>
<td>${row.daysLeft ?? "–"}</td>
<td>${phoneLabel(l, row)}</td>
<td>${row.lastSeen ? when(l, row.lastSeen) : "–"}</td>
</tr>`,
          )
    }</tbody>
</table></div>`,
  );
}

// ---- One customer ------------------------------------------------------------------------------

function shortId(install: Install): string {
  return install.installId.slice(0, 8);
}

function statusWord(lang: Lang, status: string): string {
  return t(
    lang,
    status === "paid" ? "paid" : status === "ended" ? "ended" : "trial",
  );
}

function eventText(lang: Lang, event: TimelineEvent): Html {
  switch (event.kind) {
    case "first-checkin":
      return html`${t(lang, "First check-in from install {id}", { id: shortId(event.install) })} (v${event.install.version})`;
    case "last-checkin":
      return html`${t(lang, "Last check-in from install {id}", { id: shortId(event.install) })}: v${event.install.version}, ${statusWord(lang, event.install.status)}${event.install.status === "trial" ? html`, ${t(lang, "{n} days left", { n: event.install.daysLeft })}` : ""}${event.install.verified ? html`, ${t(lang, "verified")}` : html`, ${t(lang, "unverified")}`}`;
    case "trial-ends":
      return html`${t(lang, "Trial ends on install {id}", { id: shortId(event.install) })}`;
    case "licence": {
      const licence = event.licence;
      const status =
        licence.status === "active" ? t(lang, "active") : t(lang, "cancelled");
      return html`${t(lang, "Licence")}: ${licence.plan ?? "–"}${licence.seats ? html`, ${t(lang, "{n} seats", { n: licence.seats })}` : ""}${licence.addons.length ? html` + ${licence.addons.join(", ")}` : ""}, ${status}${licence.periodEnd ? html`, ${t(lang, "period ends {date}", { date: when(lang, licence.periodEnd) })}` : ""}`;
    }
    case "licence-seen": {
      const seen = event.seen;
      return html`${t(lang, seen.kind === "license" ? "Licence key seen at check-in" : "Trial activation code seen at check-in")}: ${seen.plan ?? "–"}${seen.maxAgents ? html`, ${t(lang, "{n} digital employees", { n: seen.maxAgents })}` : ""}${seen.addons.length ? html` + ${seen.addons.join(", ")}` : ""}${seen.validUntil ? html`, ${t(lang, "valid until {date}", { date: when(lang, seen.validUntil) })}` : ""}`;
    }
    case "phone": {
      const entry = event.entry;
      if (entry.kind === "block")
        return html`${t(lang, "Phone: €23.40 block credited")} (${money(lang, entry.mils)})`;
      const kinds: Record<string, string> = {
        incoming: "incoming",
        landline: "put through to a landline",
        mobile: "put through to a mobile",
      };
      return html`${t(lang, "Phone call")}, ${t(lang, kinds[entry.kind] ?? entry.kind)}: ${t(lang, "{n} min", { n: entry.minutes })}, ${money(lang, -entry.mils)}${entry.writtenOffMils ? html` <span class="tag warn">${t(lang, "written off {amount}", { amount: money(lang, entry.writtenOffMils) })}</span>` : ""}`;
    }
    case "case":
      return html`<a href="/cases/${event.number}">${t(lang, "Case")} #${event.number}</a>: ${event.subject} (${t(lang, event.status)})`;
    case "chat":
      return html`<a href="/livechat/${event.place}">${t(lang, "Live chat")}${event.number ? ` #${event.number}` : ""}</a> (${t(lang, event.status)})`;
  }
}

export function customerPage(
  frame: Frame,
  customerId: string,
  row: CustomerRow | null,
  events: TimelineEvent[],
  banner: Html,
  canOpenCase: boolean,
  sections: Html[] = [],
): string {
  const l = frame.lang;
  const summary = row
    ? html`<dl class="facts">
<dt>${t(l, "Plan")}</dt><dd>${planLabel(l, row)}</dd>
<dt>${t(l, "Days left")}</dt><dd>${row.daysLeft ?? "–"}</dd>
<dt>${t(l, "Phone balance")}</dt><dd>${phoneLabel(l, row)}</dd>
<dt>${t(l, "Last seen")}</dt><dd>${row.lastSeen ? when(l, row.lastSeen) : "–"}</dd>
</dl>
<h2>${t(l, "Installs")}</h2>
<div class="scroll"><table>
<thead><tr><th>${t(l, "Install")}</th><th>${t(l, "Version")}</th><th>${t(l, "Status")}</th><th>${t(l, "Days left")}</th><th>${t(l, "Trial employees")}</th><th>${t(l, "People")}</th><th>${t(l, "Active in 7 days")}</th><th>${t(l, "Conversations in 7 days")}</th><th>${t(l, "Phone line")}</th><th>${t(l, "System")}</th><th>${t(l, "Proof")}</th><th>${t(l, "First seen")}</th><th>${t(l, "Last seen")}</th><th>${t(l, "Check-ins")}</th></tr></thead>
<tbody>${row.installs.map(
        (install) =>
          html`<tr><td><code>${shortId(install)}</code></td><td>${install.version}</td><td>${statusWord(l, install.status)}</td><td>${install.daysLeft}</td><td>${install.employees ?? "–"}</td><td>${install.people ?? "–"}</td><td>${install.activePeople7d ?? "–"}</td><td>${install.conversations7d ?? "–"}</td><td>${install.phoneLine == null ? "–" : t(l, install.phoneLine ? "yes" : "no")}</td><td>${install.os ?? "–"}</td><td>${install.verified ? t(l, "verified") : t(l, "unverified")}</td><td>${when(l, install.firstSeen)}</td><td>${when(l, install.lastSeen)}</td><td>${install.checkins}</td></tr>`,
      )}</tbody></table></div>`
    : html`<p>${t(l, "No check-in data for this customer.")}</p>`;
  return layout(
    frame,
    customerId,
    html`${banner}${summary}
${sections}
${canOpenCase ? html`<p><a class="button" href="/cases/new?customer=${encodeURIComponent(customerId)}">${t(l, "Open a case")}</a></p>` : ""}
<h2>${t(l, "Timeline")}</h2>
<ol class="timeline">${
      events.length === 0
        ? html`<li>${t(l, "Nothing yet.")}</li>`
        : events.map(
            (event) =>
              html`<li><time datetime="${event.at}">${when(l, event.at)}</time> ${eventText(l, event)}</li>`,
          )
    }</ol>`,
  );
}

// ---- The phone relay's lines (#109) -----------------------------------------------------------

/**
 * The lines on the phone relay, with each one's carrier (GET /board/lines, the "relay-lines"
 * snapshot), for the Phone numbers page (`billedTo`: every line, with who pays for it) and a
 * customer's page (only their lines). A customer the board has is linked to their page. Read-only:
 * a carrier is changed with the relay's CLI, which refuses it during a live call.
 */
export function relayLinesSection(
  l: Lang,
  snap: Snapshot<RelayLine[] | null>,
  options: { known: ReadonlySet<string>; billedTo: boolean },
): Html {
  const lines = snap.value;
  const banner = snap.error
    ? snap.fetchedAt
      ? html`<p class="error" role="alert">${t(l, "Could not refresh. Showing data from {time}.", { time: when(l, new Date(snap.fetchedAt).toISOString()) })}</p>`
      : html`<p class="error" role="alert">${t(l, "The phone relay's lines could not be read.")}</p>`
    : html``;
  const customer = (id: string | null) =>
    id === null
      ? t(l, "Not billed")
      : options.known.has(id)
        ? html`<a href="/customers/${encodeURIComponent(id)}">${id}</a>`
        : id;
  const body = lines
    ? html`<div class="wrap"><table><thead><tr><th>${t(l, "Line")}</th><th>${t(l, "Number")}</th><th>${t(l, "Carrier")}</th><th>${t(l, "SIP")}</th>${options.billedTo ? html`<th>${t(l, "Billed to")}</th>` : ""}<th>${t(l, "Fallback")}</th></tr></thead><tbody>
${lines.length === 0 ? html`<tr><td colspan="${options.billedTo ? 6 : 5}" class="muted">${t(l, "None")}</td></tr>` : ""}
${lines.map(
  (line) =>
    html`<tr><td>${line.name}</td><td>${line.number}</td><td>${CARRIERS[line.provider] ?? line.provider}</td><td>${line.sipDomain ? t(l, "SIP on {domain}", { domain: line.sipDomain }) : "–"}</td>${options.billedTo ? html`<td>${customer(line.billed)}</td>` : ""}<td>${t(l, line.fallback ? "yes" : "no")}</td></tr>`,
)}
</tbody></table></div>
<p class="muted">${t(l, "Read-only. A line's carrier is changed on the relay with its CLI (cli.ts provider-line), which refuses the change during a live call.")}</p>`
    : snap.error
      ? html``
      : snap.checkedAt === null
        ? html`<p class="muted">${t(l, "The phone relay's lines have not been read yet.")}</p>`
        : html`<p class="muted">${t(l, "The phone relay's lines are not connected: set RELAY_LINES_URL and RELAY_BOARD_TOKEN.")}</p>`;
  return html`<h2>${t(l, "Lines on the phone relay")}</h2>
${banner}${body}`;
}

// ---- The licence signer (Move 1, 17 Dec 2026) ----------------------------------------------------

/** An install counts as active when it checked in within this long. */
const ACTIVE_INSTALL_MS = 7 * 24 * 3_600_000;

/**
 * Installs seen in the last 7 days, by the key that signed the licence each one holds (the
 * check-in export's `licenceKey`): the number on the old key is what the release that drops it
 * (v0.1.78, 29 Dec 2026) is checked against.
 */
export function licenceKeyCounts(
  installs: readonly Install[],
  now: number,
): { old: number; new: number } {
  const active = installs.filter(
    (one) => now - Date.parse(one.lastSeen) <= ACTIVE_INSTALL_MS,
  );
  return {
    old: active.filter((one) => one.licenceKey === "old").length,
    new: active.filter((one) => one.licenceKey === "new").length,
  };
}

const SIGNING_PATHS: Record<string, string> = {
  stripe: "Checked with Stripe",
  admin: "Signed by hand",
};
const SIGNING_OUTCOMES: Record<string, string> = {
  signed: "Signed",
  refused: "Refused",
  limited: "Over the limit",
  error: "Stripe unreachable",
  pending: "Pending",
};
const ROUTINE_KINDS: Record<string, string> = {
  confirm: "Confirmations",
  addons: "Add-on grants",
};

/**
 * What BlackArk's licence signer signed and refused (GET /board/signings, the "signings" snapshot),
 * for the Services page (`customer` null: every customer, with the count of active installs still
 * on the old key) and a customer's page (only theirs). Read-only: a licence is signed or changed
 * through the customer's licence actions, which blackark.uk asks the signer for.
 */
export function signerSection(
  l: Lang,
  snap: Snapshot<SignerRecord | null>,
  installs: readonly Install[],
  now: number,
  options: { known: ReadonlySet<string>; customer: string | null },
): Html {
  const record = snap.value;
  const banner = snap.error
    ? snap.fetchedAt
      ? html`<p class="error" role="alert">${t(l, "Could not refresh. Showing data from {time}.", { time: when(l, new Date(snap.fetchedAt).toISOString()) })}</p>`
      : html`<p class="error" role="alert">${t(l, "The licence signer's record could not be read.")}</p>`
    : html``;
  const mine = options.customer
    ? installs.filter((one) => one.customerId === options.customer)
    : installs;
  const keys = licenceKeyCounts(mine, now);
  const counts = html`<p>${t(l, "Active installs (seen in 7 days) still on the old licence key: {count}", { count: keys.old })}<br>${t(l, "Active installs on the new licence key: {count}", { count: keys.new })}</p>
${options.customer ? "" : html`<p class="muted">${t(l, "The app stops trusting the old key in v0.1.78 (29 Dec 2026). An install still on it then renews onto the new key the next time it reaches blackark.uk.")}</p>`}`;
  const customer = (id: string) =>
    options.known.has(id)
      ? html`<a href="/customers/${encodeURIComponent(id)}">${id}</a>`
      : id;
  const licences = (record?.licences ?? []).filter(
    (row) => !options.customer || row.customer === options.customer,
  );
  const routine = (record?.routine ?? []).filter(
    (row) => !options.customer || row.customer === options.customer,
  );
  const body = record
    ? html`<div class="wrap"><table><thead><tr><th>${t(l, "When")}</th><th>${t(l, "Customer")}</th><th>${t(l, "How")}</th><th>${t(l, "Plan")}</th><th>${t(l, "Seats")}</th><th>${t(l, "Add-ons")}</th><th>${t(l, "Valid until")}</th><th>${t(l, "Asked by")}</th><th>${t(l, "Outcome")}</th></tr></thead><tbody>
${licences.length === 0 ? html`<tr><td colspan="9" class="muted">${t(l, "None")}</td></tr>` : ""}
${licences.map(
  (row) =>
    html`<tr><td>${when(l, row.at)}</td><td>${customer(row.customer)}</td><td>${t(l, SIGNING_PATHS[row.path] ?? row.path)}</td><td>${row.plan ?? "–"}${row.maxAgents ? ` ${row.maxAgents}` : ""}</td><td>${row.seats ?? "–"}</td><td>${row.addons.length ? row.addons.join(", ") : "–"}</td><td>${row.validUntil ? when(l, row.validUntil) : "–"}</td><td>${row.actor ?? "–"}</td><td>${t(l, SIGNING_OUTCOMES[row.outcome] ?? row.outcome)}${row.why ? html` <span class="muted">${row.why}</span>` : ""}</td></tr>`,
)}
</tbody></table></div>
<h3>${t(l, "Confirmations and add-on grants, last 24 hours")}</h3>
<div class="wrap"><table><thead><tr><th>${t(l, "Customer")}</th><th>${t(l, "Kind")}</th><th>${t(l, "Signed")}</th><th>${t(l, "Refused")}</th><th>${t(l, "Last")}</th></tr></thead><tbody>
${routine.length === 0 ? html`<tr><td colspan="5" class="muted">${t(l, "None")}</td></tr>` : ""}
${routine.map(
  (row) =>
    html`<tr><td>${customer(row.customer)}</td><td>${t(l, ROUTINE_KINDS[row.kind] ?? row.kind)}</td><td>${row.signed}</td><td>${row.refused}</td><td>${when(l, row.lastAt)}</td></tr>`,
)}
</tbody></table></div>
<p class="muted">${t(l, "Read-only. The signer signs a licence only when Stripe says it is paid, or by hand with its admin token; a licence is changed with the customer's licence actions.")}</p>`
    : snap.error
      ? html``
      : snap.checkedAt === null
        ? html`<p class="muted">${t(l, "The licence signer's record has not been read yet.")}</p>`
        : html`<p class="muted">${t(l, "The licence signer is not connected: set SIGNER_SIGNINGS_URL and SIGNER_BOARD_TOKEN.")}</p>`;
  return html`<h2>${t(l, "Licence signer")}</h2>
${counts}${banner}${body}`;
}

// ---- Emails with a password code (v0.1.80) -----------------------------------------------------

/** How many blackark.uk sent in the last 24 hours, for the Services page. Read-only: counts, no address. */
export function passwordMailsSection(
  l: Lang,
  snap: Snapshot<CheckinExport>,
  known: ReadonlySet<string>,
): Html {
  const mails = snap.value?.passwordMails;
  const body = mails
    ? html`<p>${t(l, "Sent: {sent} of at most {limit}.", { sent: mails.sent, limit: mails.limit })}${mails.keptForPaying ? html` ${t(l, "The last {count} of a day are kept for paying customers.", { count: mails.keptForPaying })}` : ""}</p>
<div class="wrap"><table><thead><tr><th>${t(l, "Customer")}</th><th>${t(l, "Sent")}</th></tr></thead><tbody>
${mails.customers.length === 0 ? html`<tr><td colspan="2" class="muted">${t(l, "None")}</td></tr>` : ""}
${mails.customers.map(
  (row) =>
    html`<tr><td>${known.has(row.customerId) ? html`<a href="/customers/${encodeURIComponent(row.customerId)}">${row.customerId}</a>` : row.customerId}</td><td>${row.sent}</td></tr>`,
)}
</tbody></table></div>
<p class="muted">${t(l, "Read-only. blackark.uk keeps the count for a day, and never the address or the code.")}</p>`
    : html`<p class="muted">${t(l, "blackark.uk does not send this count yet.")}</p>`;
  return html`<h2>${t(l, "Emails with a code for a new password, last 24 hours")}</h2>
${body}`;
}

// ---- Services ----------------------------------------------------------------------------------

export function servicesPage(
  frame: Frame,
  services: ServiceRow[],
  sections: Html[] = [],
): string {
  const l = frame.lang;
  return layout(
    frame,
    t(l, "Services"),
    html`<table>
<thead><tr><th>${t(l, "Service")}</th><th>${t(l, "State")}</th><th>${t(l, "Detail")}</th><th>${t(l, "Answered in")}</th><th>${t(l, "Last updated")}</th></tr></thead>
<tbody>${services.map(
      (row) =>
        html`<tr><td>${t(l, row.name)}</td><td>${serviceState(l, row.health)}</td><td>${t(l, row.health.detail)}</td><td>${row.health.ms !== undefined ? `${row.health.ms} ms` : "–"}</td><td>${lastUpdated(l, row.updatedAt)}</td></tr>`,
    )}</tbody></table>
<p class="muted">${t(l, "Checked when this page opens, at most once a minute.")}</p>
${sections}`,
  );
}

// ---- Issues and fixes --------------------------------------------------------------------------

export function issuesPage(
  frame: Frame,
  items: WorkItem[] | null,
  error?: string,
): string {
  const l = frame.lang;
  if (items === null) {
    return layout(
      frame,
      t(l, "Issues and fixes"),
      html`${notice(error)}<p>${t(l, "GitHub is not connected yet. It needs a read-only token, after Amgad's yes.")}</p>`,
    );
  }
  const groups = new Map<string, WorkItem[]>();
  for (const item of items) {
    for (const label of item.labels.length ? item.labels : ["(no label)"]) {
      groups.set(label, [...(groups.get(label) ?? []), item]);
    }
  }
  const states: Array<WorkItem["state"]> = ["open", "merged", "closed"];
  const labels = [...groups.keys()].sort((a, b) =>
    a === "(no label)" ? 1 : b === "(no label)" ? -1 : a.localeCompare(b),
  );
  return layout(
    frame,
    t(l, "Issues and fixes"),
    html`${notice(error)}
${labels.map((label) => {
  const inLabel = groups.get(label) ?? [];
  return html`<section class="group"><h2>${label === "(no label)" ? t(l, "No label") : label} <small>(${inLabel.length})</small></h2>
${states.map((state) => {
  const inState = inLabel.filter((item) => item.state === state);
  return inState.length
    ? html`<h3>${t(l, state === "open" ? "Open" : state === "merged" ? "Merged" : "Closed")}</h3><ul>${inState.map(
        (item) =>
          html`<li><a href="${item.url}" rel="noreferrer">#${item.number}</a> ${item.kind === "pr" ? html`<span class="tag">PR</span> ` : ""}${item.title} <small class="muted">${when(l, item.updatedAt)}</small></li>`,
      )}</ul>`
    : html``;
})}</section>`;
})}${items.length === 0 ? html`<p>${t(l, "No issues.")}</p>` : ""}`,
  );
}

// ---- Audit log ---------------------------------------------------------------------------------

export function auditPage(
  frame: Frame,
  rows: AuditRow[],
  page: number,
  pages: number,
  chain: { brokenAt: number | null; checkedAt: number } | null,
): string {
  const l = frame.lang;
  return layout(
    frame,
    t(l, "Audit log"),
    html`${
      chain === null
        ? html`<p class="info">${t(l, "The chain of entries is checked every night; it has not been checked yet.")}</p>`
        : chain.brokenAt === null
          ? html`<p class="info">${t(l, "The chain of entries was intact at {time}.", { time: when(l, new Date(chain.checkedAt).toISOString()) })}</p>`
          : html`<p class="error" role="alert">${t(l, "Entry {n} does not follow from the one before: the log was changed outside the board.", { n: chain.brokenAt })}</p>`
    }
<div class="scroll"><table>
<thead><tr><th>#</th><th>${t(l, "When")}</th><th>${t(l, "Who")}</th><th>${t(l, "Action")}</th><th>${t(l, "On")}</th><th>${t(l, "Result")}</th><th>${t(l, "Detail")}</th></tr></thead>
<tbody>${rows.map(
      (row) =>
        html`<tr${row.outcome === "refused" ? html` class="refused"` : ""}><td>${row.id}</td><td>${when(l, row.at)}</td><td>${row.actor ?? "–"}${row.role ? html` <small class="muted">${roleName(l, row.role)}</small>` : ""}</td><td><code>${row.action}</code></td><td>${row.target ?? ""}</td><td>${row.outcome === "ok" ? t(l, "ok") : t(l, "refused")}</td><td>${row.detail ?? ""}</td></tr>`,
    )}</tbody></table></div>
<p class="pager">${page > 1 ? html`<a href="/audit?page=${page - 1}">${t(l, "Newer")}</a> ` : ""}${t(l, "Page {n} of {m}", { n: page, m: Math.max(1, pages) })}${page < pages ? html` <a href="/audit?page=${page + 1}">${t(l, "Older")}</a>` : ""}</p>`,
  );
}

// ---- Accounts ----------------------------------------------------------------------------------

export function accountsPage(
  frame: Frame,
  accounts: Account[],
  manageable: Role[],
  canManageRow: (account: Account) => boolean,
  message?: { setupLink?: string; username?: string; error?: string },
  withEmail = false,
): string {
  const l = frame.lang;
  const csrf = frame.csrf ?? "";
  const statusText: Record<string, string> = {
    pending: "Waiting for setup",
    active: "Active",
    disabled: "Disabled",
  };
  return layout(
    frame,
    t(l, "Accounts"),
    html`${notice(message?.error)}
${
  message?.setupLink
    ? html`<div class="info" role="status"><p>${t(l, "Setup link for {name}, valid for 24 hours. It is shown only now: give it to that person yourself, not by email or chat in the clear.", { name: message.username ?? "" })}</p><p><code class="secret">${message.setupLink}</code></p></div>`
    : ""
}
<div class="scroll"><table>
<thead><tr><th>${t(l, "User name")}</th><th>${t(l, "Role")}</th><th>${t(l, "Status")}</th><th>${t(l, "Added")}</th><th></th></tr></thead>
<tbody>${accounts.map(
      (account) =>
        html`<tr><td>${account.username}</td><td>${roleName(l, account.role)}</td><td>${t(l, statusText[account.status] ?? account.status)}</td><td>${when(l, account.created_at)}${account.created_by ? html` <small class="muted">${account.created_by}</small>` : ""}</td><td>${
          canManageRow(account)
            ? html`<form method="post" action="/accounts" class="inline"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="username" value="${account.username}"><button name="action" value="reset" class="ghost">${t(l, "Reset passkey and 2FA")}</button>${account.status !== "disabled" ? html` <button name="action" value="disable" class="ghost danger">${t(l, "Disable")}</button>` : ""}</form>`
            : ""
        }</td></tr>`,
    )}</tbody></table></div>
<h2>${t(l, "Add an account")}</h2>
<form method="post" action="/accounts" class="stack">
  <input type="hidden" name="csrf" value="${csrf}">
  <input type="hidden" name="action" value="create">
  <label>${t(l, "User name")} <small class="muted">${t(l, "lower-case letters, digits, dot, dash")}</small><input name="username" required pattern="[a-z0-9][a-z0-9._\\-]{1,31}" maxlength="32"></label>
  ${withEmail ? html`<label>${t(l, "Cloudflare Access email")}<input name="email" type="email" required maxlength="254"></label>` : ""}
  <label>${t(l, "Role")}<select name="role">${manageable.map((role) => html`<option value="${role}">${roleName(l, role)}</option>`)}</select></label>
  <button type="submit">${t(l, "Add and make a setup link")}</button>
</form>`,
  );
}

// ---- Billing (Stripe, read-only) ---------------------------------------------------------------

function subscriptionState(lang: Lang, row: StripeSubscription): Html {
  const kind =
    row.status === "active" || row.status === "trialing"
      ? row.cancelAtPeriodEnd
        ? "warn"
        : "ok"
      : row.status === "past_due" ||
          row.status === "unpaid" ||
          row.status === "incomplete"
        ? "bad"
        : "muted";
  const word =
    row.cancelAtPeriodEnd && row.status === "active"
      ? "ends at period end"
      : row.status.replace(/_/g, " ");
  return html`<span class="tag ${kind}">${t(lang, word)}</span>`;
}

function customerLink(customerId: string): Html {
  return customerId.startsWith("stripe-")
    ? html`<code>${customerId}</code>`
    : html`<a href="/customers/${encodeURIComponent(customerId)}">${customerId}</a>`;
}

export function billingPage(
  frame: Frame,
  data: BillingSnapshot | null,
  error?: string,
): string {
  const l = frame.lang;
  if (data === null) {
    return layout(
      frame,
      t(l, "Billing"),
      html`${error ? html`<p class="error" role="alert">${error}</p>` : ""}<p>${t(l, "Stripe is not connected yet. It needs a restricted read-only key, made by COO.")}</p>`,
    );
  }
  const order = (row: StripeSubscription) =>
    row.status === "past_due" || row.status === "unpaid"
      ? 0
      : row.status === "active"
        ? 1
        : 2;
  const subscriptions = [...data.subscriptions].sort(
    (a, b) => order(a) - order(b) || a.customerId.localeCompare(b.customerId),
  );
  return layout(
    frame,
    t(l, "Billing"),
    html`${error ? html`<p class="error" role="alert">${error}</p>` : ""}
<h2>${t(l, "Failed payments")} <small>(${data.failed.length})</small></h2>
${
  data.failed.length === 0
    ? html`<p>${t(l, "No failed payments.")}</p>`
    : html`<div class="scroll"><table>
<thead><tr><th>${t(l, "Customer")}</th><th>${t(l, "Amount due")}</th><th>${t(l, "Attempts")}</th><th>${t(l, "Next attempt")}</th><th>${t(l, "Since")}</th></tr></thead>
<tbody>${data.failed.map(
        (row) =>
          html`<tr><td>${customerLink(row.customerId)}</td><td>${money(l, row.amountDueCents * 10)}</td><td>${row.attempts}</td><td>${row.nextAttempt ? when(l, row.nextAttempt) : "–"}</td><td>${when(l, row.at)}</td></tr>`,
      )}</tbody></table></div>`
}
<h2>${t(l, "Subscriptions")} <small>(${subscriptions.length})</small></h2>
<div class="scroll"><table>
<thead><tr><th>${t(l, "Customer")}</th><th>${t(l, "State")}</th><th>${t(l, "Renews or ends")}</th><th>${t(l, "Amount")}</th></tr></thead>
<tbody>${subscriptions.map(
      (row) =>
        html`<tr><td>${customerLink(row.customerId)}</td><td>${subscriptionState(l, row)}</td><td>${row.currentPeriodEnd ? when(l, row.currentPeriodEnd) : "–"}</td><td>${money(l, row.amountCents * 10)}${row.interval ? html` / ${t(l, row.interval)}` : ""}</td></tr>`,
    )}</tbody></table></div>
<p class="muted">${t(l, "From Stripe with a read-only key, at most once a minute. No names, emails or cards are read.")}</p>`,
  );
}
