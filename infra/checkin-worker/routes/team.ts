/**
 * POST /checkin/team/ (team/index.php): staff sub-profiles for the app, EUR 15 a month each on top of
 * Ark Team's seats (EUR 144 a year on an annual subscription), off until the first one, paid before
 * it counts; free ones while a trial lasts; never raised when the team shrinks; changed only by the
 * install it was first changed on. The team list goes to the Control Board, never kept here.
 */

import { sha256Hex } from "../crypto";
import {
  bodyText,
  type Ctx,
  JSON_HEADERS,
  jsonOrEmpty,
  NO_INDEX,
} from "../ctx";
import {
  ARK_SUBPROFILE_MAX,
  ARK_SUBPROFILE_STEP,
  boardFlush,
  boardSend,
  checkoutForm,
  installProofOk,
  listOf,
  paidOrRecent,
  stripeApi,
  subprofileFree,
  subprofilePaid,
  subprofilePrice,
  subscriptionInterval,
} from "../lib";
import {
  CUSTOMER_ID,
  cutChars,
  INSTALL_ID,
  isArray,
  isEmail,
  isInt,
  isoZ,
  jsonDecode,
  phpJson,
  type Row,
  rawurlencode,
  str,
} from "../php";

const HEADERS = { ...JSON_HEADERS, ...NO_INDEX };
const reply = (status: number, body: Record<string, unknown> = {}) =>
  jsonOrEmpty(status, body, HEADERS);

export async function team(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST") return reply(405);
  const raw = await bodyText(request, 1048576);
  const body = raw === null ? null : jsonDecode(raw);
  if (!isArray(body)) return reply(400);
  const customer = str(body.customerId ?? "");
  const install = str(body.installId ?? "");
  if (!CUSTOMER_ID.test(customer) || customer === "unverified")
    return reply(400);
  if (!INSTALL_ID.test(install)) return reply(403);
  const quantity = body.quantity ?? null;
  if (
    quantity !== null &&
    (!isInt(quantity) || quantity < 0 || quantity > ARK_SUBPROFILE_MAX)
  ) {
    return reply(400, { error: "Not a number of sub-profiles." });
  }
  const db = ctx.db;
  const at = ctx.time();
  await db.run("DELETE FROM team_requests WHERE at < ?", at - 3600);
  const count = (who: string) =>
    db
      .value("SELECT COUNT(*) FROM team_requests WHERE install_id = ?", who)
      .then(Number);
  if ((await count(install)) >= ctx.num("servers_per_install_per_hour", 60))
    return reply(429);
  const address = await ctx.addressKey();
  if ((await count(address)) >= ctx.num("team_per_address_per_hour", 120))
    return reply(429);
  await db.run(
    "INSERT INTO team_requests (install_id, at) VALUES (?, ?), (?, ?)",
    install,
    at,
    address,
    at,
  );
  if (!(await paidOrRecent(ctx, body.proof ?? null, customer)))
    return reply(403);
  await boardFlush(ctx, 5);
  const before = await subprofilePaid(ctx, customer);
  const free = await subprofileFree(ctx, customer);
  let want: number | null =
    quantity === null ? null : Math.max(0, (quantity as number) - free);
  if (quantity !== null) {
    const last = await db.value(
      "SELECT quantity FROM team_asked WHERE customer_id = ?",
      customer,
    );
    const shrinks =
      body.shrink === true ||
      (last !== undefined && (quantity as number) < Number(last));
    if (shrinks) want = Math.min(want as number, before.paid);
  }
  let checkoutUrl: string | null = null;
  if (want !== null && want !== before.paid) {
    const holder = await db.value(
      "SELECT install_id FROM team_bindings WHERE customer_id = ?",
      customer,
    );
    if (holder !== undefined && str(holder) !== install) {
      return reply(403, {
        error:
          "Only the ArkAgent your sub-profiles were bought on can change them. Ask BlackArk to move them to this one.",
        code: "other_install",
      });
    }
    if (
      holder === undefined &&
      !(await installProofOk(ctx, body.proof ?? null, customer, 0))
    ) {
      return reply(403, {
        error: "Activate this ArkAgent with its current licence key first.",
        code: "proof_ended",
      });
    }
    if (want > before.paid + ARK_SUBPROFILE_STEP) {
      return reply(400, {
        error: `Add at most ${ARK_SUBPROFILE_STEP} sub-profiles at a time.`,
        code: "too_many_at_once",
      });
    }
    await db.run("DELETE FROM team_changes WHERE at < ?", at - 86400);
    const changes = Number(
      await db.value(
        "SELECT COUNT(*) FROM team_changes WHERE customer_id = ?",
        customer,
      ),
    );
    if (changes >= 20)
      return reply(429, {
        error:
          "Too many changes to sub-profiles today. Try again tomorrow, or ask BlackArk.",
      });
    await db.run(
      "INSERT INTO team_changes (customer_id, at) VALUES (?, ?)",
      customer,
      at,
    );
    if (holder === undefined) {
      await db.run(
        "INSERT INTO team_bindings (customer_id, install_id, at) VALUES (?, ?, ?)",
        customer,
        install,
        at,
      );
    }
    const plan = await db.first<Row>(
      "SELECT * FROM subprofile_plans WHERE customer_id = ?",
      customer,
    );
    const change = {
      quantity: want,
      proration_behavior: "always_invoice",
      payment_behavior: "pending_if_incomplete",
    };
    if (plan && str(plan.item_id) !== "") {
      await stripeApi(
        ctx,
        `/v1/subscription_items/${rawurlencode(str(plan.item_id))}`,
        change,
      );
    } else if (want > 0) {
      const licence = str(
        (await db.value(
          "SELECT subscription_id FROM licenses WHERE customer_id = ? AND status = 'active' AND subscription_id LIKE 'sub_%' ORDER BY updated_at DESC LIMIT 1",
          customer,
        )) ?? "",
      );
      const interval =
        licence !== ""
          ? ((await subscriptionInterval(ctx, licence)) ?? "month")
          : "month";
      const price = await subprofilePrice(ctx, interval);
      if (price === null)
        return reply(503, { error: "Sub-profiles cannot be bought yet." });
      if (licence !== "") {
        const item = await stripeApi(ctx, "/v1/subscription_items", {
          ...change,
          subscription: licence,
          price,
          metadata: { kind: "subprofiles", customer_id: customer },
        });
        await db.run(
          `INSERT INTO subprofile_plans (customer_id, subscription_id, item_id, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(customer_id) DO UPDATE SET subscription_id = excluded.subscription_id, item_id = excluded.item_id, updated_at = excluded.updated_at`,
          customer,
          licence,
          str(item?.id ?? ""),
          ctx.time(),
        );
      } else {
        const meta = { kind: "subprofiles", customer_id: customer };
        const session = await stripeApi(
          ctx,
          "/v1/checkout/sessions",
          checkoutForm(ctx, {
            mode: "subscription",
            client_reference_id: customer,
            success_url: `${ctx.base()}/buy/?done=team`,
            cancel_url: ctx.text("buy_cancel_url", "https://blackark.uk/"),
            metadata: meta,
            subscription_data: { metadata: meta },
            line_items: [{ price, quantity: want }],
          }),
        );
        const url = session ? str(session.url ?? "") : "";
        if (!url.startsWith("https://checkout.stripe.com/")) {
          ctx.log("ark-team: Stripe did not open a sub-profile checkout.");
          return reply(502, {
            error: "The payment page did not open. Try again shortly.",
          });
        }
        checkoutUrl = url;
        await db.run(
          `INSERT INTO subprofile_plans (customer_id, session_id, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(customer_id) DO UPDATE SET session_id = excluded.session_id, updated_at = excluded.updated_at`,
          customer,
          str(session?.id ?? ""),
          ctx.time(),
        );
      }
    }
  }
  if (quantity !== null) {
    await db.run(
      `INSERT INTO team_asked (customer_id, quantity, at) VALUES (?, ?, ?)
       ON CONFLICT(customer_id) DO UPDATE SET quantity = excluded.quantity, at = excluded.at`,
      customer,
      quantity as number,
      ctx.time(),
    );
  }
  const after = await subprofilePaid(ctx, customer);
  const seen = await db.first<{ paid: number; status: string }>(
    "SELECT paid, status FROM subprofile_plans WHERE customer_id = ?",
    customer,
  );
  if (
    seen &&
    (Number(seen.paid) !== after.paid || str(seen.status) !== after.status) &&
    after.subscription !== null
  ) {
    await boardSend(ctx, "/intake/order", {
      kind: "subprofiles",
      event: "changed",
      customerId: customer,
      subscriptionId: after.subscription,
      quantity: after.paid,
      status:
        after.status === "active"
          ? "active"
          : after.paid === 0 && after.status === "canceled"
            ? "cancelled"
            : "past_due",
      startedAt: isoZ(ctx.time()),
    });
    await db.run(
      "UPDATE subprofile_plans SET paid = ?, status = ?, updated_at = ? WHERE customer_id = ?",
      after.paid,
      after.status,
      ctx.time(),
      customer,
    );
  }
  const members = body.members ?? null;
  const memberList = isArray(members) ? listOf(members) : null;
  if (memberList !== null && memberList.length <= ARK_SUBPROFILE_MAX + 5) {
    const text = (v: unknown, max: number) =>
      typeof v === "string" ? cutChars(v, max) : "";
    const clean: Row[] = [];
    for (const one of memberList) {
      if (!isArray(one)) continue;
      clean.push({
        name: text(one.name ?? "", 120),
        email: isEmail(one.email ?? "") ? str(one.email) : "",
        role:
          one.role === "admin" || one.role === "subprofile"
            ? one.role
            : "subprofile",
        status: ["pending_payment", "active", "suspended"].includes(
          one.status as string,
        )
          ? one.status
          : "active",
        createdAt: text(one.createdAt ?? "", 40),
        agents: isInt(one.agents) ? Math.max(0, one.agents) : 0,
      });
    }
    // The same digest as the PHP's hash('sha256', json_encode($clean)), so a copied database agrees.
    const digest = await sha256Hex(phpJson(clean));
    const old = await db.value(
      "SELECT digest FROM team_digests WHERE customer_id = ?",
      customer,
    );
    if (old !== digest) {
      await boardSend(ctx, "/intake/team", {
        customerId: customer,
        members: clean,
      });
      await db.run(
        `INSERT INTO team_digests (customer_id, digest, at) VALUES (?, ?, ?)
         ON CONFLICT(customer_id) DO UPDATE SET digest = excluded.digest, at = excluded.at`,
        customer,
        digest,
        ctx.time(),
      );
    }
  }
  return reply(200, {
    paid: after.paid + free,
    status: after.status,
    checkoutUrl,
    ...(free > 0 ? { free } : {}),
  });
}
