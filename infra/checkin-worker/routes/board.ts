/**
 * POST /checkin/board/ (board/index.php): the Control Board's management of blackark.uk. Signed with
 * `board_secret` both ways, each nonce taken once. "customer" reads one customer's whole record,
 * never a key, token or email; every other action changes one thing and is logged in board_actions.
 */

import { hex, randomBytes } from "../crypto";
import { answer, bodyRaw, type Ctx, JSON_HEADERS, NO_INDEX } from "../ctx";
import {
  ARK_AGENT_TIERS,
  ARK_SUBPROFILE_STEP,
  actionLog,
  atC,
  intOf,
  licenceEvidence,
  now,
  phoneMonth,
  phonePost,
  phoneState,
  sealLineToken,
  signRow,
  subprofileFree,
} from "../lib";
import {
  CUSTOMER_ID,
  isArray,
  isEmail,
  isInt,
  isoC,
  jsonDecode,
  phpJson,
  phpTrim,
  type Row,
  str,
  strtotime,
} from "../php";
import { lineTokenOk, serverAttachProblem } from "./admin";
import { signedAnswer, signedRequest, takeNonce } from "./export";

const HEADERS = { ...JSON_HEADERS, ...NO_INDEX };
const plain = (status: number, body: Row) =>
  answer(status, phpJson(body, { slashes: true, unicode: true }), HEADERS);

const DAILY_LIMIT =
  "The licence signer signs a few licences by hand a day, and that limit is reached. Try again tomorrow, or raise LIMIT_ADMIN_PER_DAY on the signer.";

/**
 * board_resign: a key signed again from what the licence row says. A grant or an extension goes to
 * the signer with the board's actor; a released purchase is checked with Stripe (`actor` null).
 */
async function resign(
  ctx: Ctx,
  subscription: string,
  actor: string | null = null,
  reason = "",
  refusal?: { code: string | null },
): Promise<boolean> {
  const row = await ctx.db.first<Row>(
    "SELECT * FROM licenses WHERE subscription_id = ?",
    subscription,
  );
  if (row?.status !== "active" || !row.plan || !row.period_end) return false;
  const signed = await signRow(
    ctx,
    row,
    await licenceEvidence(
      ctx,
      row,
      actor === null ? null : `board:${actor}`,
      reason,
    ),
    refusal,
  );
  if (!signed) return false;
  await ctx.db.run(
    "UPDATE licenses SET license_key = ?, valid_until = ?, signer = ?, signer_retry_at = NULL, updated_at = ? WHERE subscription_id = ?",
    signed.key,
    signed.valid_until,
    signed.signer,
    now(ctx),
    subscription,
  );
  return true;
}

export async function board(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST") return plain(405, { error: "POST only." });
  const secret = ctx.text("board_secret");
  if (secret.length < 32) return plain(503, { error: "Not configured." });
  const raw = await bodyRaw(request, 8192);
  if (raw === null) return plain(413, { error: "Too large." });
  const refusal = (status: number, message: string) =>
    plain(status, { error: message });
  const signed = await signedRequest(request, ctx, secret, raw.bytes, refusal);
  if (signed instanceof Response) return signed;
  if (!(await takeNonce(ctx, "board_nonces", signed.nonce)))
    return plain(409, { error: "Already used." });
  const nonce = signed.nonce;
  const respond = (status: number, body: Row) =>
    signedAnswer(
      ctx,
      status,
      phpJson(body, { slashes: true, unicode: true }),
      nonce,
      secret,
      HEADERS,
    );
  const refuse = (message: string) => respond(400, { error: message });
  const request_ = jsonDecode(raw.text);
  if (!isArray(request_)) return respond(400, { error: "Not JSON." });
  const req = request_ as Row;
  const action = str(req.action ?? "");
  const actor = str(req.actor ?? "");
  if (!/^[A-Za-z0-9._@-]{1,80}$/.test(actor)) return refuse("Say who acts.");
  const done = async (target: string, detail: Row, name = action) => {
    await actionLog(ctx, actor, name, target, detail);
    return respond(200, { ok: true, action: name, target });
  };
  const db = ctx.db;
  const customer = str(req.customerId ?? "");
  const subscription = str(req.subscriptionId ?? "");
  const customerOk = CUSTOMER_ID.test(customer);
  const subscriptionOk = /^(sub_[A-Za-z0-9_]+|board_[a-f0-9]{16})$/.test(
    subscription,
  );
  const until = (value: unknown): number | null => {
    if (
      typeof value !== "string" ||
      new TextEncoder().encode(value).length > 40
    )
      return null;
    const time = strtotime(value);
    return time === null || time <= ctx.time() ? null : time;
  };
  const at = ctx.time();

  switch (action) {
    case "customer": {
      if (!customerOk) return refuse("No such customer.");
      const licences = (
        await db.all<Row>(
          "SELECT subscription_id, plan, seats, max_agents, addons, status, period_end, valid_until, held, stripe_customer, license_key IS NOT NULL AS has_key, updated_at FROM licenses WHERE customer_id = ? ORDER BY updated_at DESC",
          customer,
        )
      ).map((row) => ({
        subscriptionId: row.subscription_id,
        stripeCustomer: row.stripe_customer,
        plan: row.plan,
        seats: row.seats === null ? null : intOf(row.seats),
        maxAgents: row.max_agents === null ? null : intOf(row.max_agents),
        addons: row.addons ? str(row.addons).split(",") : [],
        status: row.status,
        held: intOf(row.held),
        periodEnd: atC(row.period_end),
        validUntil: row.valid_until,
        keySigned: intOf(row.has_key) === 1,
        updatedAt: row.updated_at,
      }));
      const phone = await db.first<Row>(
        "SELECT balance_mils, auto_topup, auto_topup_failed_at, auto_topup_failure, updated_at FROM phone_accounts WHERE customer_id = ?",
        customer,
      );
      const ledger = await db.all<Row>(
        "SELECT kind, minutes, mils, written_off_mils, at FROM phone_ledger WHERE customer_id = ? ORDER BY id DESC LIMIT 50",
        customer,
      );
      const numbers = await db.all<Row>(
        "SELECT * FROM phone_numbers WHERE customer_id = ? ORDER BY ordered_at",
        customer,
      );
      const servers = await db.all<Row>(
        "SELECT * FROM private_servers WHERE customer_id = ? ORDER BY ordered_at",
        customer,
      );
      const supportRows = await db.all<Row>(
        "SELECT subscription_id, status, started_at, paid_until FROM support_plans WHERE customer_id = ? ORDER BY started_at",
        customer,
      );
      const trainingRows = await db.all<Row>(
        "SELECT subscription_id, agents, status, ordered_at, paid_until FROM training_orders WHERE customer_id = ? ORDER BY ordered_at",
        customer,
      );
      const plan = await db.first<Row>(
        "SELECT subscription_id, paid, status FROM subprofile_plans WHERE customer_id = ?",
        customer,
      );
      const freeRow = await db.first<Row>(
        "SELECT count, until FROM subprofile_free WHERE customer_id = ?",
        customer,
      );
      const bound = await db.first<Row>(
        "SELECT install_id, at FROM team_bindings WHERE customer_id = ?",
        customer,
      );
      const addon = await db.first<Row>(
        "SELECT mode, subscription_id, status, started_at FROM phone_addons WHERE customer_id = ?",
        customer,
      );
      const trials = await db.all<Row>(
        "SELECT install_id, issued_at, until FROM selfserve_trials WHERE customer_id = ? ORDER BY issued_at DESC",
        customer,
      );
      return respond(200, {
        customerId: customer,
        licences,
        phone: phone
          ? {
              balanceMils: intOf(phone.balance_mils),
              state: phoneState(ctx, intOf(phone.balance_mils)),
              autoTopup: intOf(phone.auto_topup) === 1,
              autoTopupFailedAt: phone.auto_topup_failed_at || null,
              autoTopupFailure: phone.auto_topup_failure || null,
              month: await phoneMonth(ctx, customer),
              updatedAt: phone.updated_at,
            }
          : null,
        ledger: ledger.map((row) => ({
          kind: row.kind,
          minutes: intOf(row.minutes),
          mils: intOf(row.mils),
          writtenOffMils: intOf(row.written_off_mils),
          at: row.at,
        })),
        numbers: numbers.map((row) => ({
          subscriptionId: row.subscription_id,
          status: row.status,
          number: row.number,
          orderedAt: atC(row.ordered_at),
          paidUntil: atC(row.paid_until),
          readyAt: atC(row.ready_at),
          tokenSet: row.line_token !== null,
          bound: row.install_id !== null,
        })),
        servers: servers.map((row) => ({
          subscriptionId: row.subscription_id,
          tier: row.tier,
          status: row.status,
          orderedAt: atC(row.ordered_at),
          paidUntil: atC(row.paid_until),
          baseUrl: row.base_url,
          model: row.model,
          keySet: row.api_key !== null,
        })),
        support: supportRows.map((row) => ({
          subscriptionId: row.subscription_id,
          status: row.status,
          startedAt: atC(row.started_at),
          paidUntil: atC(row.paid_until),
        })),
        training: trainingRows.map((row) => ({
          subscriptionId: row.subscription_id,
          agents: intOf(row.agents),
          status: row.status,
          orderedAt: atC(row.ordered_at),
          paidUntil: atC(row.paid_until),
        })),
        phoneAddon: addon
          ? {
              mode: addon.mode,
              subscriptionId: addon.subscription_id,
              status: addon.status,
              startedAt: atC(addon.started_at),
            }
          : null,
        subprofiles: {
          subscriptionId: plan?.subscription_id ?? null,
          paid: plan ? intOf(plan.paid) : 0,
          status: plan?.status ?? "none",
          free: await subprofileFree(ctx, customer),
          freeSetHere: freeRow
            ? { count: intOf(freeRow.count), until: atC(freeRow.until) }
            : null,
        },
        boundInstall: bound
          ? { installId: bound.install_id, since: atC(bound.at) }
          : null,
        trials: trials.map((row) => ({
          installId: row.install_id,
          issuedAt: atC(row.issued_at),
          until: atC(row.until),
        })),
      });
    }
    case "licence.issue": {
      const plan = str(req.plan ?? "");
      const seats = req.seats ?? 1;
      const max = req.maxAgents ?? null;
      const addons = req.addons ?? [];
      const end = until(req.until ?? null);
      if (!customerOk) return refuse("No such customer.");
      if (!["agent", "team", "enterprise"].includes(plan))
        return refuse("Choose ArkAgent, Ark Team or Enterprise.");
      if (!isInt(seats) || seats < 1 || seats > 500)
        return refuse("Seats are 1 to 500.");
      if (max !== null && !ARK_AGENT_TIERS.includes(max as number)) {
        return refuse("The tier is 5, 10 or 20 digital employees per person.");
      }
      if (!isArray(addons) || Object.values(addons).some((a) => a !== "phone"))
        return refuse("The only add-on is phone.");
      if (end === null) return refuse("Give an end date in the future.");
      const id = `board_${hex(randomBytes(8))}`;
      await db.run(
        "INSERT INTO licenses (subscription_id, customer_id, plan, seats, addons, period_end, status, max_agents, held, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, 0, ?)",
        id,
        customer,
        plan,
        seats,
        Object.values(addons).map(str).join(","),
        end,
        plan === "team" ? (max as number | null) : null,
        now(ctx),
      );
      const refusal: { code: string | null } = { code: null };
      if (
        !(await resign(
          ctx,
          id,
          actor,
          "Granted on the Control Board.",
          refusal,
        ))
      ) {
        // Nothing was signed, so nothing is granted: no row without a key stays behind.
        await db.run(
          "DELETE FROM licenses WHERE subscription_id = ? AND license_key IS NULL",
          id,
        );
        return refuse(
          refusal.code === "daily_limit"
            ? DAILY_LIMIT
            : "blackark.uk could not sign the key: check the licence signer (or license_secret_key before it).",
        );
      }
      return done(`licence:${id}`, {
        customerId: customer,
        plan,
        seats,
        maxAgents: max,
        addons,
        until: isoC(end),
      });
    }
    case "licence.extend": {
      const end = until(req.until ?? null);
      if (!subscriptionOk || end === null)
        return refuse("Give the licence and an end date in the future.");
      const before = await db.value(
        "SELECT period_end FROM licenses WHERE subscription_id = ?",
        subscription,
      );
      const update = await db.run(
        "UPDATE licenses SET period_end = ?, updated_at = ? WHERE subscription_id = ? AND status = 'active'",
        end,
        now(ctx),
        subscription,
      );
      if (update.changes !== 1) return refuse("No such active licence.");
      const refusal: { code: string | null } = { code: null };
      if (
        !(await resign(
          ctx,
          subscription,
          actor,
          "Extended on the Control Board.",
          refusal,
        ))
      ) {
        // Not signed, so not extended: the row goes back to the end it had.
        await db.run(
          "UPDATE licenses SET period_end = ? WHERE subscription_id = ? AND period_end = ?",
          typeof before === "number" ? before : null,
          subscription,
          end,
        );
        return refuse(
          refusal.code === "daily_limit"
            ? DAILY_LIMIT
            : "Nothing was changed: the key could not be signed. Check the licence signer, then extend it again.",
        );
      }
      return done(`licence:${subscription}`, { until: isoC(end) });
    }
    case "licence.cancel": {
      if (!subscriptionOk) return refuse("No such licence.");
      const update = await db.run(
        "UPDATE licenses SET status = 'canceled', held = 4, updated_at = ? WHERE subscription_id = ? AND status = 'active'",
        now(ctx),
        subscription,
      );
      if (update.changes !== 1) return refuse("No such active licence.");
      return done(`licence:${subscription}`, {});
    }
    case "licence.release":
    case "licence.refuse": {
      const held = intOf(
        (await db.value(
          "SELECT held FROM licenses WHERE subscription_id = ?",
          subscription,
        )) ?? 0,
      );
      if (!subscriptionOk || held !== 1)
        return refuse("No such held purchase.");
      if (action === "licence.refuse") {
        await db.run(
          "UPDATE licenses SET held = 3, status = 'refused', updated_at = ? WHERE subscription_id = ?",
          now(ctx),
          subscription,
        );
      } else {
        await db.run(
          "UPDATE licenses SET held = 2, updated_at = ? WHERE subscription_id = ?",
          now(ctx),
          subscription,
        );
        await resign(ctx, subscription);
      }
      return done(`licence:${subscription}`, {});
    }
    case "phone.credit": {
      const mils = req.mils ?? null;
      const note = phpTrim(str(req.note ?? ""));
      if (
        !customerOk ||
        !isInt(mils) ||
        mils === 0 ||
        Math.abs(mils) > 10000000
      ) {
        return refuse(
          "Give the customer and an amount in mils, up to EUR 10,000 either way.",
        );
      }
      if (note === "" || Array.from(note).length > 200)
        return refuse("Say why, in a sentence.");
      await phonePost(
        ctx,
        customer,
        `board:${nonce}`,
        mils > 0 ? "board_credit" : "board_debit",
        0,
        mils,
      );
      return done(`phone:${customer}`, { mils, note });
    }
    case "phone.contact": {
      const email = phpTrim(str(req.email ?? ""));
      const country = phpTrim(str(req.country ?? "")).toUpperCase();
      if (
        !customerOk ||
        new TextEncoder().encode(email).length > 254 ||
        !isEmail(email) ||
        !/^[A-Z]{2}$/.test(country)
      ) {
        return refuse(
          "Give the customer, an email address and a 2-letter country code (GR).",
        );
      }
      const update = await db.run(
        "UPDATE phone_accounts SET email = ?, country = ?, updated_at = ? WHERE customer_id = ?",
        email,
        country,
        now(ctx),
        customer,
      );
      if (update.changes !== 1)
        return refuse("This customer has no phone balance.");
      return done(`phone:${customer}`, { email, country });
    }
    case "phone.autotopup": {
      const on = req.on ?? null;
      if (!customerOk || typeof on !== "boolean")
        return refuse("Give the customer and on or off.");
      const update = await db.run(
        "UPDATE phone_accounts SET auto_topup = ?, updated_at = ? WHERE customer_id = ?",
        on ? 1 : 0,
        now(ctx),
        customer,
      );
      if (update.changes !== 1)
        return refuse("This customer has no phone balance.");
      return done(`phone:${customer}`, { on });
    }
    case "number.attach": {
      const number = phpTrim(str(req.number ?? ""));
      const token = phpTrim(str(req.lineToken ?? ""));
      const status = await db.value(
        "SELECT status FROM phone_numbers WHERE subscription_id = ?",
        subscription,
      );
      if (!subscriptionOk || status === undefined || status === "cancelled")
        return refuse("No such number order, or it was cancelled.");
      if (!/^\+[1-9][0-9]{6,14}$/.test(number))
        return refuse(
          "Give the number in +E.164 form, for example +302101234567.",
        );
      if (!lineTokenOk(token))
        return refuse(
          "The line token is 20 to 200 visible characters, as the relay printed it.",
        );
      const sealed = sealLineToken(ctx, token);
      if (sealed === null)
        return refuse(
          "Set relay_secret in config.php first: line tokens are kept sealed with it.",
        );
      await db.run(
        "UPDATE phone_numbers SET status = 'ready', number = ?, line_token = ?, install_id = NULL, ready_at = ?, updated_at = ? WHERE subscription_id = ?",
        number,
        sealed,
        at,
        at,
        subscription,
      );
      return done(`number:${subscription}`, { number });
    }
    case "number.free": {
      const update = await db.run(
        "UPDATE phone_numbers SET install_id = NULL, updated_at = ? WHERE subscription_id = ? AND status = 'ready'",
        at,
        subscription,
      );
      if (!subscriptionOk || update.changes !== 1)
        return refuse("No such ready number.");
      return done(`number:${subscription}`, {});
    }
    case "number.relay_removed": {
      const update = await db.run(
        "UPDATE phone_numbers SET number = NULL, updated_at = ? WHERE subscription_id = ? AND status = 'cancelled'",
        at,
        subscription,
      );
      if (!subscriptionOk || update.changes !== 1)
        return refuse("No such cancelled number.");
      return done(`number:${subscription}`, {});
    }
    case "server.attach": {
      const url = phpTrim(str(req.baseUrl ?? ""));
      const model = phpTrim(str(req.model ?? ""));
      const key = phpTrim(str(req.apiKey ?? ""));
      const status = await db.value(
        "SELECT status FROM private_servers WHERE subscription_id = ?",
        subscription,
      );
      if (!subscriptionOk || status === undefined || status === "cancelled")
        return refuse("No such server order, or it was cancelled.");
      const problem = serverAttachProblem(url, model, key);
      if (problem) return refuse(problem);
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
      return done(`server:${subscription}`, { baseUrl, model });
    }
    case "server.stop": {
      const update = await db.run(
        "UPDATE private_servers SET status = 'stopped', updated_at = ? WHERE subscription_id = ? AND status = 'ready'",
        at,
        subscription,
      );
      if (!subscriptionOk || update.changes !== 1)
        return refuse("No such ready server.");
      return done(`server:${subscription}`, {});
    }
    case "team.unbind": {
      if (!customerOk) return refuse("No such customer.");
      const removed = await db.run(
        "DELETE FROM team_bindings WHERE customer_id = ?",
        customer,
      );
      if (removed.changes !== 1)
        return refuse("This customer's sub-profiles are bound to no computer.");
      return done(`team:${customer}`, {});
    }
    case "subprofiles.free": {
      const count = req.count ?? null;
      const end = until(req.until ?? null);
      if (
        !customerOk ||
        !isInt(count) ||
        count < 0 ||
        count > ARK_SUBPROFILE_STEP
      ) {
        return refuse(
          `Give the customer and 0 to ${ARK_SUBPROFILE_STEP} free sub-profiles.`,
        );
      }
      if (count > 0 && end === null)
        return refuse("Give an end date in the future.");
      if (count === 0) {
        await db.run(
          "DELETE FROM subprofile_free WHERE customer_id = ?",
          customer,
        );
      } else {
        await db.run(
          `INSERT INTO subprofile_free (customer_id, count, until, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(customer_id) DO UPDATE SET count = excluded.count, until = excluded.until, updated_at = excluded.updated_at`,
          customer,
          count,
          end,
          at,
        );
      }
      return done(`team:${customer}`, { count, until: end ? isoC(end) : null });
    }
    case "stripe.log": {
      const what = str(req.stripeAction ?? "");
      const stage = str(req.stage ?? "");
      const result = str(req.result ?? "");
      if (
        !customerOk ||
        !subscriptionOk ||
        !subscription.startsWith("sub_") ||
        !/^stripe\.[a-z_]{3,20}$/.test(what) ||
        !["asked", "ok", "refused"].includes(stage) ||
        new TextEncoder().encode(result).length > 1200
      ) {
        return refuse(
          "Give the customer, the Stripe subscription, the action and its stage.",
        );
      }
      return done(`stripe:${subscription}`, { customer, stage, result }, what);
    }
    default:
      return refuse("Unknown action.");
  }
}
