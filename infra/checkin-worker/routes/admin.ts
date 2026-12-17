/**
 * /checkin/admin/ (admin/index.php): the trial status page behind the admin lock and a password;
 * held purchases, self-serve trials, Ark Private Server orders and further phone numbers, with the
 * forms staff use on them. PHP's session becomes a row in `admin_sessions`, found by a hash of the
 * cookie (ark_checkin_admin), with PHP's 24 minutes of idle life.
 */

import {
  fromBase64,
  hashEquals,
  hex,
  passwordVerify,
  randomBytes,
  sha256Hex,
} from "../crypto";
import {
  answer,
  type Ctx,
  html,
  NO_INDEX,
  redirect,
  SECURITY_HEADERS,
} from "../ctx";
import {
  actionLog,
  now,
  sealLineToken,
  serverCatalogue,
  signLicense,
} from "../lib";
import { h, isoC, isoZ, phpTrim, str } from "../php";

const COOKIE = "ark_checkin_admin";
const SESSION_SECONDS = 1440;
const BASE_HEADERS = {
  ...SECURITY_HEADERS,
  "Cache-Control": "no-store",
  ...NO_INDEX,
};

function text(
  status: number,
  body: string,
  extra: Record<string, string> = {},
): Response {
  return answer(status, body, {
    ...BASE_HEADERS,
    "Content-Type": "text/plain; charset=utf-8",
    ...extra,
  });
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The user name and password from basic auth, or two empty strings (ark_basic_credentials). */
function basicCredentials(request: Request): [string, string] {
  const header = (request.headers.get("authorization") ?? "").replace(
    /^[ \t\n\r\0\v]+|[ \t\n\r\0\v]+$/g,
    "",
  );
  const match = /^Basic\s+([A-Za-z0-9+/=]{1,1024})$/i.exec(header);
  if (!match) return ["", ""];
  const bytes = fromBase64(match[1] as string);
  if (!bytes) return ["", ""];
  const pair = new TextDecoder().decode(bytes);
  const at = pair.indexOf(":");
  if (at < 0) return ["", ""];
  return [pair.slice(0, at), pair.slice(at + 1)];
}

/** ark_admin_lock: answers when the lock stays shut; null when it opens. */
async function adminLock(request: Request, ctx: Ctx): Promise<Response | null> {
  if (!ctx.secure && ctx.cfg<unknown>("admin_allow_http", false) !== true) {
    if (request.method === "GET") {
      const base = ctx.base();
      return redirect(
        301,
        `${base.startsWith("https://") ? base : "https://blackark.uk/checkin"}/admin/`,
        BASE_HEADERS,
      );
    }
    return text(403, "Use https.\n");
  }
  const user = ctx.text("admin_lock_user");
  const hash = ctx.text("admin_lock_hash");
  if (user === "" || hash === "") {
    return text(
      503,
      "The admin lock is not set up. Set admin_lock_user and admin_lock_hash in config.php.\n",
    );
  }
  const [givenUser, givenPassword] = basicCredentials(request);
  const db = ctx.db;
  const address = await ctx.addressKey();
  await db.run("DELETE FROM login_failures WHERE at < ?", ctx.time() - 900);
  const mine = Number(
    await db.value(
      "SELECT COUNT(*) FROM login_failures WHERE address = ?",
      address,
    ),
  );
  const locked =
    mine >= 10 ||
    Number(await db.value("SELECT COUNT(*) FROM login_failures")) >= 200;
  // Both checks always run, so a right user name is not told apart from a wrong one by timing.
  const userOk = hashEquals(user, givenUser);
  const passwordOk = passwordVerify(givenPassword, hash);
  if (!locked && userOk && passwordOk) return null;
  if (!locked && (givenUser !== "" || givenPassword !== "")) {
    await db.run(
      "INSERT INTO login_failures (at, address) VALUES (?, ?)",
      ctx.time(),
      address,
    );
    await pause(1000);
  }
  return text(
    401,
    locked
      ? "Too many wrong passwords. Try again in 15 minutes.\n"
      : "The admin page is locked.\n",
    { "WWW-Authenticate": 'Basic realm="BlackArk admin", charset="UTF-8"' },
  );
}

type Session = { csrf: string; signed_in: number };

function cookieValue(request: Request): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === COOKIE) {
      const value = rest.join("=");
      return /^[a-f0-9]{32,64}$/.test(value) ? value : null;
    }
  }
  return null;
}

/** Europe/Athens "d/m/Y H:i", as the PHP's athens(); "–" for none. */
function athens(iso: string | null | undefined): string {
  if (!iso) return "–";
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return h(iso);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Athens",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(at))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

export async function admin(request: Request, ctx: Ctx): Promise<Response> {
  const locked = await adminLock(request, ctx);
  if (locked) return locked;
  const db = ctx.db;
  const at = ctx.time();
  await db.run("DELETE FROM admin_sessions WHERE at < ?", at - SESSION_SECONDS);

  // The session (PHP's session_start): a new one when the browser has none that is alive.
  let id = cookieValue(request);
  let session: Session | null = id
    ? await db.first<Session>(
        "SELECT csrf, signed_in FROM admin_sessions WHERE id = ?",
        await sha256Hex(id),
      )
    : null;
  const setCookie: string[] = [];
  const cookie = (value: string) =>
    `${COOKIE}=${value}; path=/checkin/admin/; HttpOnly; SameSite=Strict${ctx.secure ? "; Secure" : ""}`;
  if (!session || !id) {
    id = hex(randomBytes(16));
    session = { csrf: "", signed_in: 0 };
    await db.run(
      "INSERT INTO admin_sessions (id, csrf, signed_in, at) VALUES (?, '', 0, ?)",
      await sha256Hex(id),
      at,
    );
    setCookie.push(cookie(id));
  } else {
    await db.run(
      "UPDATE admin_sessions SET at = ? WHERE id = ?",
      at,
      await sha256Hex(id),
    );
  }
  const save = async () =>
    db.run(
      "UPDATE admin_sessions SET csrf = ?, signed_in = ?, at = ? WHERE id = ?",
      session?.csrf ?? "",
      session?.signed_in ?? 0,
      at,
      await sha256Hex(id as string),
    );
  const out = (response: Response) => {
    for (const value of setCookie) response.headers.append("Set-Cookie", value);
    return response;
  };

  const form =
    request.method === "POST"
      ? new URLSearchParams(await request.text())
      : new URLSearchParams();
  const post = (name: string) => form.get(name) ?? "";
  const csrfOk = () => hashEquals(session?.csrf ?? "", post("csrf"));
  const signedIn = () => Boolean(session?.signed_in);
  let error = "";
  let notice = "";
  const action = post("action");

  if (action === "logout" && csrfOk()) {
    await db.run(
      "DELETE FROM admin_sessions WHERE id = ?",
      await sha256Hex(id),
    );
    return redirect(302, "./", { ...BASE_HEADERS });
  }
  if (action === "login") {
    const address = await ctx.addressKey();
    await db.run("DELETE FROM login_failures WHERE at < ?", at - 900);
    const failures = Number(
      await db.value(
        "SELECT COUNT(*) FROM login_failures WHERE address = ?",
        address,
      ),
    );
    const everyone = Number(
      await db.value("SELECT COUNT(*) FROM login_failures"),
    );
    const hash = ctx.text("admin_password_hash");
    if (failures >= 10 || everyone >= 200) {
      error = "Too many wrong passwords. Try again in 15 minutes.";
    } else if (
      !csrfOk() ||
      hash === "" ||
      !passwordVerify(post("password"), hash)
    ) {
      await db.run(
        "INSERT INTO login_failures (at, address) VALUES (?, ?)",
        at,
        address,
      );
      await pause(1000);
      error = "Wrong password.";
    } else {
      // session_regenerate_id(true): a new id, the old one gone.
      await db.run(
        "DELETE FROM admin_sessions WHERE id = ?",
        await sha256Hex(id),
      );
      id = hex(randomBytes(16));
      await db.run(
        "INSERT INTO admin_sessions (id, csrf, signed_in, at) VALUES (?, ?, 1, ?)",
        await sha256Hex(id),
        session.csrf,
        at,
      );
      return redirect(302, "./", { ...BASE_HEADERS, "Set-Cookie": cookie(id) });
    }
  }
  const refused = () => out(text(403, "Sign in again."));
  if (action === "licence_release" || action === "licence_refuse") {
    if (!signedIn() || !csrfOk()) return refused();
    const subscription = post("subscription");
    const held = Number(
      (await db.value(
        "SELECT held FROM licenses WHERE subscription_id = ?",
        subscription,
      )) ?? 0,
    );
    if (held !== 1) {
      error = "No such held purchase.";
    } else if (action === "licence_refuse") {
      await db.run(
        "UPDATE licenses SET held = 3, status = 'refused', updated_at = ? WHERE subscription_id = ?",
        now(ctx),
        subscription,
      );
      await actionLog(
        ctx,
        "admin-page",
        "licence.refuse",
        `licence:${subscription}`,
        {},
      );
      notice =
        "Refused. Refund it in Stripe, and cancel the subscription there.";
    } else {
      await db.run(
        "UPDATE licenses SET held = 2, updated_at = ? WHERE subscription_id = ?",
        now(ctx),
        subscription,
      );
      const row = await db.first<Record<string, unknown>>(
        "SELECT * FROM licenses WHERE subscription_id = ?",
        subscription,
      );
      if (row && row.status === "active" && row.plan && row.period_end) {
        const addons = row.addons ? str(row.addons).split(",") : [];
        const signed = await signLicense(
          ctx,
          str(row.customer_id),
          str(row.plan),
          Number(row.seats),
          addons,
          Number(row.period_end),
          row.max_agents === null ? null : Number(row.max_agents),
        );
        if (signed) {
          await db.run(
            "UPDATE licenses SET license_key = ?, valid_until = ?, updated_at = ? WHERE subscription_id = ?",
            signed.key,
            signed.valid_until,
            now(ctx),
            subscription,
          );
        }
      }
      await actionLog(
        ctx,
        "admin-page",
        "licence.release",
        `licence:${subscription}`,
        {},
      );
      notice = "Released. The buyer's key page shows the key.";
    }
  }
  if (action === "server_attach" || action === "server_stop") {
    if (!signedIn() || !csrfOk()) return refused();
    const subscription = post("subscription");
    const current = await db.value(
      "SELECT status FROM private_servers WHERE subscription_id = ?",
      subscription,
    );
    if (current === undefined) {
      error = "No such order.";
    } else if (action === "server_stop") {
      await db.run(
        "UPDATE private_servers SET status = 'stopped', updated_at = ? WHERE subscription_id = ?",
        at,
        subscription,
      );
      await actionLog(
        ctx,
        "admin-page",
        "server.stop",
        `server:${subscription}`,
        {},
      );
      notice = "Marked stopped.";
    } else {
      const url = phpTrim(post("base_url"));
      const model = phpTrim(post("model"));
      const key = phpTrim(post("api_key"));
      const problem = serverAttachProblem(url, model, key);
      if (problem) {
        error = problem;
      } else {
        const baseUrl = url.replace(/\/+$/, "");
        await db.run(
          "UPDATE private_servers SET status = 'ready', base_url = ?, model = ?, api_key = ?, ready_at = ?, updated_at = ? WHERE subscription_id = ?",
          baseUrl,
          model,
          key,
          at,
          at,
          subscription,
        );
        await actionLog(
          ctx,
          "admin-page",
          "server.attach",
          `server:${subscription}`,
          { baseUrl, model },
        );
        notice =
          "Attached. The customer's app picks it up within a few minutes.";
      }
    }
  }
  if (action === "number_attach") {
    if (!signedIn() || !csrfOk()) return refused();
    const subscription = post("subscription");
    const current = await db.value(
      "SELECT status FROM phone_numbers WHERE subscription_id = ?",
      subscription,
    );
    const number = phpTrim(post("number"));
    const token = phpTrim(post("line_token"));
    const sealed =
      current !== undefined && current !== "cancelled" && lineTokenOk(token)
        ? sealLineToken(ctx, token)
        : null;
    if (current === undefined) error = "No such order.";
    else if (current === "cancelled") error = "This number was cancelled.";
    else if (!/^\+[1-9][0-9]{6,14}$/.test(number))
      error = "Give the number in +E.164 form, for example +302101234567.";
    else if (!lineTokenOk(token))
      error =
        "The line token is 20 to 200 visible characters, as the relay printed it.";
    else if (sealed === null)
      error =
        "Set relay_secret in config.php first: line tokens are kept sealed with it.";
    else {
      await db.run(
        "UPDATE phone_numbers SET status = 'ready', number = ?, line_token = ?, install_id = NULL, ready_at = ?, updated_at = ? WHERE subscription_id = ?",
        number,
        sealed,
        at,
        at,
        subscription,
      );
      await actionLog(
        ctx,
        "admin-page",
        "number.attach",
        `number:${subscription}`,
        { number },
      );
      notice =
        "Attached. The customer's app offers the number within a few minutes.";
    }
  }
  if (action === "number_relay_removed") {
    if (!signedIn() || !csrfOk()) return refused();
    await db.run(
      "UPDATE phone_numbers SET number = NULL, updated_at = ? WHERE subscription_id = ? AND status = 'cancelled'",
      at,
      post("subscription"),
    );
    await actionLog(
      ctx,
      "admin-page",
      "number.relay_removed",
      `number:${post("subscription")}`,
      {},
    );
    notice = "Noted: the line is gone from the relay.";
  }
  if (session.csrf === "") {
    session.csrf = hex(randomBytes(16));
    await save();
  }
  const page = await renderPage(ctx, session.csrf, signedIn(), error, notice);
  return out(html(200, page, BASE_HEADERS));
}

/** The checks on a server's address, model and key (admin page and board alike). */
export function serverAttachProblem(
  url: string,
  model: string,
  key: string,
): string | null {
  let parts: URL | null = null;
  try {
    parts = new URL(url);
  } catch {
    parts = null;
  }
  if (
    parts?.protocol !== "https:" ||
    parts.hostname === "" ||
    parts.username !== "" ||
    parts.password !== "" ||
    /[?#]/.test(url) ||
    !/\/v1\/?$/.test(parts.pathname) ||
    new TextEncoder().encode(url).length > 300
  ) {
    return "The address must be https, with no name, password or query, and end in /v1.";
  }
  if (
    model === "" ||
    new TextEncoder().encode(model).length > 120 ||
    hasControl(model)
  ) {
    return "Give the model name the server answers to.";
  }
  const keyBytes = new TextEncoder().encode(key).length;
  if (keyBytes < 16 || keyBytes > 512 || /[^\x21-\x7e]/.test(key)) {
    return "The key must be 16 to 512 visible characters, with no spaces.";
  }
  return null;
}

/** Whether text has a character below space (the PHP's /[\x00-\x1f]/). */
export function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++)
    if (text.charCodeAt(i) < 0x20) return true;
  return false;
}

export function lineTokenOk(token: string): boolean {
  const bytes = new TextEncoder().encode(token).length;
  return bytes >= 20 && bytes <= 200 && !/[^\x21-\x7e]/.test(token);
}

async function renderPage(
  ctx: Ctx,
  csrf: string,
  signedIn: boolean,
  error: string,
  notice: string,
): Promise<string> {
  const db = ctx.db;
  let body = "";
  if (!signedIn) {
    body = `
  <h1>Trial check-ins</h1>
  <p class="note">BlackArk staff only.</p>
  <form class="login" method="post" action="./">
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
    <input type="hidden" name="action" value="login">
    <input type="hidden" name="csrf" value="${h(csrf)}">
    <button type="submit">Sign in</button>
    ${error !== "" ? `<p class="error" role="alert">${h(error)}</p>` : ""}
  </form>
`;
  } else {
    const rows = await db.all<Record<string, unknown>>(
      "SELECT * FROM installs ORDER BY customer_id, last_seen DESC",
    );
    const recent = isoZ(ctx.time() - 7 * 86400);
    const stale = isoZ(ctx.time() - 2 * 86400);
    const perCustomer: Record<string, number> = {};
    for (const row of rows) {
      if (str(row.last_seen) >= recent && Number(row.verified) === 1) {
        perCustomer[str(row.customer_id)] =
          (perCustomer[str(row.customer_id)] ?? 0) + 1;
      }
    }
    body += `
  <header>
    <div>
      <h1>Trial check-ins</h1>
      <p class="note">${rows.length} installs. Times are Athens time. Each install reports once a day; nothing about conversations is sent.</p>
    </div>
    <form method="post" action="./">
      <input type="hidden" name="action" value="logout">
      <input type="hidden" name="csrf" value="${h(csrf)}">
      <button type="submit">Sign out</button>
    </form>
  </header>
  <div class="wrap">
  <table>
    <thead><tr>
      <th>Customer</th><th>Install</th><th>Version</th><th>Status</th><th>Days left</th>
      <th>Ends</th><th>Employees</th><th>Signed profile</th><th>Last check-in</th><th>First seen</th><th>Check-ins</th>
    </tr></thead>
    <tbody>
`;
    if (!rows.length)
      body += `      <tr><td colspan="11" class="muted">No install has checked in yet.</td></tr>\n`;
    for (const row of rows) {
      const second =
        Number(row.verified) === 1 &&
        (perCustomer[str(row.customer_id)] ?? 0) > 1;
      const isStale = str(row.last_seen) < stale;
      body += `      <tr>
        <td>${h(row.customer_id)}${second ? ' <span class="flag" title="More than one install of this customer checked in during the last 7 days">· second install</span>' : ""}</td>
        <td class="muted">${h(str(row.install_id).slice(0, 8))}…</td>
        <td>${h(row.version)}</td>
        <td>${h(row.status)}</td>
        <td>${Number(row.days_left)}</td>
        <td>${athens(row.ends_at as string | null)}</td>
        <td>${row.employees === null ? "–" : Number(row.employees)}</td>
        <td>${Number(row.verified) === 1 ? '<span class="ok">verified</span>' : '<span class="muted">unverified</span>'}</td>
        <td${isStale ? ' class="flag" title="Not heard from in over 2 days"' : ""}>${athens(row.last_seen as string)}</td>
        <td>${athens(row.first_seen as string)}</td>
        <td>${Number(row.checkins)}</td>
      </tr>
`;
    }
    body += `    </tbody>
  </table>
  </div>
`;
    const held = await db.all<Record<string, unknown>>(
      "SELECT subscription_id, customer_id, stripe_customer, plan, seats, updated_at FROM licenses WHERE held = 1 ORDER BY updated_at DESC",
    );
    body += `  <h2>Held purchases</h2>
  <p class="note">A purchase made through a buy link ArkAgent did not sign, or under a customer id another Stripe customer already pays for. No key is signed until you release it. Check with the customer who paid; refuse and refund it if it is not theirs.</p>
  <div class="wrap">
  <table>
    <thead><tr><th>Customer id</th><th>Bought by (Stripe)</th><th>Plan</th><th>Seats</th><th>When</th><th></th></tr></thead>
    <tbody>
${held.length ? "" : '      <tr><td colspan="6" class="muted">None.</td></tr>\n'}`;
    for (const one of held) {
      body += `      <tr>
        <td class="flag">${h(one.customer_id)}</td>
        <td>${h(one.stripe_customer)}</td>
        <td>${h(one.plan)}</td>
        <td>${Number(one.seats)}</td>
        <td>${athens(str(one.updated_at))}</td>
        <td>
          <form method="post" action="./" class="attach">
            <input type="hidden" name="csrf" value="${h(csrf)}">
            <input type="hidden" name="subscription" value="${h(one.subscription_id)}">
            <button type="submit" name="action" value="licence_release">Release</button>
            <button type="submit" name="action" value="licence_refuse">Refuse</button>
          </form>
        </td>
      </tr>
`;
    }
    body += `    </tbody>
  </table>
  </div>
`;
    const trials = await db.all<Record<string, unknown>>(
      "SELECT * FROM selfserve_trials ORDER BY issued_at DESC LIMIT 200",
    );
    body += `  <h2>Self-serve trials</h2>
  <p class="note">Started from the app with a verified email (v0.1.58): 7 days of Ark Team 5, one per email, computer and company domain. The newest 200.</p>
  <div class="wrap">
  <table>
    <thead><tr><th>Customer id</th><th>Company</th><th>Name</th><th>Email</th><th>Started</th><th>Ends</th></tr></thead>
    <tbody>
${trials.length ? "" : '      <tr><td colspan="6" class="muted">None yet.</td></tr>\n'}`;
    for (const trial of trials) {
      body += `      <tr>
        <td>${h(trial.customer_id)}</td>
        <td>${h(trial.company)}</td>
        <td>${h(trial.name)}</td>
        <td>${h(trial.email)}</td>
        <td>${athens(isoZ(Number(trial.issued_at)))}</td>
        <td>${athens(isoZ(Number(trial.until)))}</td>
      </tr>
`;
    }
    body += `    </tbody>
  </table>
  </div>
`;
    const orders = await db.all<Record<string, unknown>>(
      "SELECT * FROM private_servers ORDER BY ordered_at DESC",
    );
    const catalogue = serverCatalogue();
    body += `  <h2>Ark Private Server orders</h2>
  <p class="note">Each paid order. Set the server up at the supplier, then attach it: its https address ending in /v1, the model it serves, and its key. The key is not shown again.</p>
  ${notice !== "" ? `<p class="ok" role="status">${h(notice)}</p>` : ""}
  ${error !== "" ? `<p class="error" role="alert">${h(error)}</p>` : ""}
  <div class="wrap">
  <table>
    <thead><tr><th>Customer</th><th>Tier</th><th>Status</th><th>Ordered</th><th>Paid until</th><th>Server</th><th></th></tr></thead>
    <tbody>
${orders.length ? "" : '      <tr><td colspan="7" class="muted">No order yet.</td></tr>\n'}`;
    for (const order of orders) {
      const status = str(order.status);
      body += `      <tr>
        <td>${h(order.customer_id)}</td>
        <td>${h(catalogue[str(order.tier)]?.name ?? order.tier)}</td>
        <td${status === "setting_up" ? ' class="flag"' : ""}>${h(status)}</td>
        <td>${athens(isoC(Number(order.ordered_at)))}</td>
        <td>${order.paid_until ? athens(isoC(Number(order.paid_until))) : "–"}</td>
        <td>${order.base_url ? `${h(order.base_url)} · ${h(order.model)} · key set` : "–"}</td>
        <td>
`;
      if (["setting_up", "ready", "stopped"].includes(status)) {
        body += `          <form method="post" action="./" class="attach">
            <input type="hidden" name="action" value="server_attach">
            <input type="hidden" name="csrf" value="${h(csrf)}">
            <input type="hidden" name="subscription" value="${h(order.subscription_id)}">
            <input name="base_url" type="url" placeholder="https://…/v1" aria-label="Server address" required>
            <input name="model" placeholder="Model" aria-label="Model" required>
            <input name="api_key" type="password" placeholder="Key" aria-label="Key" autocomplete="off" required>
            <button type="submit">Attach</button>
          </form>
`;
      }
      if (status === "ready") {
        body += `          <form method="post" action="./">
            <input type="hidden" name="action" value="server_stop">
            <input type="hidden" name="csrf" value="${h(csrf)}">
            <input type="hidden" name="subscription" value="${h(order.subscription_id)}">
            <button type="submit">Mark stopped</button>
          </form>
`;
      }
      body += `        </td>
      </tr>
`;
    }
    body += `    </tbody>
  </table>
  </div>
`;
    const numbers = await db.all<Record<string, unknown>>(
      "SELECT * FROM phone_numbers ORDER BY ordered_at DESC",
    );
    body += `  <h2>Phone numbers</h2>
  <p class="note">Each further number a customer paid for, beyond the one in the phone add-on. Buy the number, add its line to the relay (<code>./deploy.sh add-line</code>, then <code>bill-line</code> to this customer), then attach the number and the line token the relay printed. The token is not shown again; the customer's app offers the number once it is attached.</p>
  <div class="wrap">
  <table>
    <thead><tr><th>Customer</th><th>Order</th><th>Status</th><th>Ordered</th><th>Paid until</th><th>Number</th><th></th></tr></thead>
    <tbody>
${numbers.length ? "" : '      <tr><td colspan="7" class="muted">No order yet.</td></tr>\n'}`;
    for (const order of numbers) {
      const status = str(order.status);
      body += `      <tr>
        <td>${h(order.customer_id)}</td>
        <td>${h(order.subscription_id)}</td>
        <td${status === "setting_up" ? ' class="flag"' : ""}>${h(status)}</td>
        <td>${athens(isoC(Number(order.ordered_at)))}</td>
        <td>${order.paid_until ? athens(isoC(Number(order.paid_until))) : "–"}</td>
        <td>${order.number ? `${h(order.number)}${status === "cancelled" ? "" : " · token set"}` : "–"}</td>
        <td>
`;
      if (status === "cancelled" && order.number) {
        body += `          <p class="flag">Cancelled: remove its line at the relay (<code>./deploy.sh remove-line</code>), then mark it done.</p>
          <form method="post" action="./">
            <input type="hidden" name="action" value="number_relay_removed">
            <input type="hidden" name="csrf" value="${h(csrf)}">
            <input type="hidden" name="subscription" value="${h(order.subscription_id)}">
            <button type="submit">Removed at the relay</button>
          </form>
`;
      }
      if (status === "setting_up" || status === "ready") {
        body += `          <form method="post" action="./" class="attach">
            <input type="hidden" name="action" value="number_attach">
            <input type="hidden" name="csrf" value="${h(csrf)}">
            <input type="hidden" name="subscription" value="${h(order.subscription_id)}">
            <input name="number" placeholder="+30…" aria-label="Number" required>
            <input name="line_token" type="password" placeholder="Line token" aria-label="Line token" autocomplete="off" required>
            <button type="submit">Attach</button>
          </form>
`;
      }
      body += `        </td>
      </tr>
`;
    }
    body += `    </tbody>
  </table>
  </div>
`;
  }
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Trial check-ins</title>
<style>
  body { font: 15px/1.45 system-ui, sans-serif; margin: 0; padding: 24px 16px; color: #1d1d1f; background: #fafafa; }
  main { max-width: 1100px; margin: 0 auto; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  p.note { color: #555; margin: 0 0 20px; }
  table { border-collapse: collapse; width: 100%; background: #fff; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #e5e5e5; white-space: nowrap; }
  th { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: #666; }
  .wrap { overflow-x: auto; }
  .flag { color: #b3261e; font-weight: 600; }
  .ok { color: #1b6e2e; }
  .muted { color: #888; }
  form.login { max-width: 320px; background: #fff; padding: 20px; border: 1px solid #e5e5e5; }
  input[type=password] { width: 100%; padding: 8px; margin: 8px 0 12px; box-sizing: border-box; }
  button { padding: 8px 14px; }
  .error { color: #b3261e; }
  header { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; flex-wrap: wrap; }
</style>
</head>
<body>
<main>
${body}</main>
</body>
</html>
`;
}
