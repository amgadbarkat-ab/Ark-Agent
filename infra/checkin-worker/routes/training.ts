/**
 * POST /checkin/training/: "Train your agents" for the app, with the install's proof.
 *   {customerId, installId, version, proof}            how things stand: the prices, a signed buy
 *                                                      link, and this customer's orders
 *   + upload: {request, sha256, package}               the package of a PAID order: checked against this
 *                                                      service's own record, then passed on to the
 *                                                      Control Board. Nothing of it is kept here.
 *   + cancel: <request>                                ends that subscription with its paid month
 * Every answer is how things stand after what was asked.
 */
import { TRAINING_TIERS } from "../../../shared/training";
import { sha256Hex } from "../crypto";
import {
  bodyText,
  type Ctx,
  JSON_HEADERS,
  jsonOrEmpty,
  NO_INDEX,
} from "../ctx";
import {
  boardPost,
  buyUrl,
  intOf,
  paidOrRecent,
  requestAllowed,
  stripeApi,
} from "../lib";
import {
  CUSTOMER_ID,
  INSTALL_ID,
  isArray,
  isoC,
  jsonDecode,
  phpJson,
  type Row,
  rawurlencode,
  str,
} from "../php";
import { boardOrder, REQUEST_ID, tellBoard, trainingOpen } from "../training";

const HEADERS = { ...JSON_HEADERS, ...NO_INDEX };
const reply = (status: number, body: Record<string, unknown> = {}) =>
  jsonOrEmpty(status, body, HEADERS);
/** As much as one.com's forwarder passes on. */
const MAX_BODY = 4_194_304;

export async function training(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST") return reply(405);
  const raw = await bodyText(request, MAX_BODY);
  const body = raw === null ? null : jsonDecode(raw);
  if (!isArray(body)) return reply(400);
  const customer = str(body.customerId ?? "");
  const install = str(body.installId ?? "");
  if (!CUSTOMER_ID.test(customer) || customer === "unverified")
    return reply(400);
  if (!INSTALL_ID.test(install)) return reply(403);
  if (!(await requestAllowed(ctx, "training", install, 60, 240)))
    return reply(429);
  if (!(await paidOrRecent(ctx, body.proof ?? null, customer)))
    return reply(403);
  const db = ctx.db;
  const order = (wanted: unknown) =>
    typeof wanted === "string" && REQUEST_ID.test(wanted)
      ? db.first<Row>(
          "SELECT * FROM training_orders WHERE customer_id = ? AND request_id = ? ORDER BY status = 'ended', ordered_at LIMIT 1",
          customer,
          wanted,
        )
      : null;

  const upload = body.upload ?? null;
  if (upload !== null) {
    if (!isArray(upload) || typeof upload.package !== "string")
      return reply(400);
    const row = await order(upload.request);
    if (!row || row.status === "ended")
      return reply(402, { error: "This training is not paid." });
    if ((await sha256Hex(upload.package)) !== upload.sha256) return reply(400);
    if (!row.received_at) {
      const { status } = await boardPost(
        ctx,
        ctx.text("intake_url").replace(/\/intake\/app$/, "/intake/training"),
        phpJson(
          {
            ...boardOrder(row),
            sha256: upload.sha256,
            package: upload.package,
          },
          { slashes: true, unicode: true },
        ),
        30_000,
      );
      if (status !== 200) {
        ctx.log(`ark-training: the board did not take a package (${status})`);
        return reply(502);
      }
      await db.run(
        "UPDATE training_orders SET received_at = ?, updated_at = ? WHERE subscription_id = ?",
        ctx.time(),
        ctx.time(),
        str(row.subscription_id),
      );
    }
  }

  if ((body.cancel ?? null) !== null) {
    const row = await order(body.cancel);
    if (!row) return reply(404);
    if (row.status !== "ending" && row.status !== "ended") {
      const answer = await stripeApi(
        ctx,
        `/v1/subscriptions/${rawurlencode(str(row.subscription_id))}`,
        { cancel_at_period_end: "true" },
      );
      if (answer?.cancel_at_period_end !== true) {
        ctx.log("ark-training: Stripe did not take a cancellation.");
        return reply(502);
      }
      await db.run(
        "UPDATE training_orders SET status = 'ending', updated_at = ? WHERE subscription_id = ? AND status <> 'ended'",
        ctx.time(),
        str(row.subscription_id),
      );
      await tellBoard(ctx, str(row.subscription_id));
    }
  }

  const open = trainingOpen(ctx);
  const orders = await db.all<Row>(
    "SELECT * FROM training_orders WHERE customer_id = ? ORDER BY ordered_at DESC LIMIT 100",
    customer,
  );
  return reply(200, {
    open,
    tiers: open
      ? TRAINING_TIERS.map(({ key, upTo, monthlyCents }) => ({
          key,
          upTo,
          monthlyCents,
        }))
      : [],
    buyUrl: open ? await buyUrl(ctx, customer, "&training=") : null,
    orders: orders.map((row) => ({
      request: str(row.request_id),
      agents: intOf(row.agents),
      // A payment that failed is Stripe's to try again; the service goes on until it gives up.
      status: row.status === "past_due" ? "active" : str(row.status),
      orderedAt: isoC(intOf(row.ordered_at)),
      paidUntil: row.paid_until ? isoC(intOf(row.paid_until)) : null,
      received: Boolean(row.received_at),
    })),
  });
}
