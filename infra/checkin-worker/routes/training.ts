/**
 * POST /checkin/training/: "Train your agents" for the app, with the install's proof.
 *   {customerId, installId, version, proof}    how things stand: the prices and this customer's orders
 *   + order: {request, agents, sha256, cancelHash}
 *                                              the payment page for that one package, signed for it
 *   + upload: {request, package, agreedVersion, agreedAt}
 *                                              the package of a PAID order. It must be the one that was
 *                                              paid for, with as many employees in it, by this service's
 *                                              own record; then it goes on to the Control Board. Nothing of
 *                                              it is kept here.
 *   + cancel: {request, secret}                ends the training with its paid month. The secret is the
 *                                              ordering app's own: the proof alone, which staff may hold
 *                                              too, does not cancel.
 * Every answer is how things stand after what was asked.
 */
import { TRAINING_TIERS } from "../../../shared/training";
import { hashEquals, sha256Hex } from "../crypto";
import {
  bodyText,
  type Ctx,
  JSON_HEADERS,
  jsonOrEmpty,
  NO_INDEX,
} from "../ctx";
import {
  boardPost,
  intOf,
  paidOrRecent,
  requestAllowed,
  stripeApi,
} from "../lib";
import {
  CUSTOMER_ID,
  field,
  INSTALL_ID,
  isArray,
  isoC,
  jsonDecode,
  phpJson,
  type Row,
  rawurlencode,
  str,
} from "../php";
import {
  boardOrder,
  orderForOk,
  REQUEST_ID,
  tellBoard,
  trainingBuyUrl,
  trainingOpen,
} from "../training";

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
  const wanted = async (request: unknown): Promise<Row[]> =>
    typeof request === "string" && REQUEST_ID.test(request)
      ? db.all<Row>(
          "SELECT * FROM training_orders WHERE customer_id = ? AND request_id = ? AND status <> 'ended' ORDER BY ordered_at",
          customer,
          request,
        )
      : [];

  let buyUrl: string | null = null;
  const order = body.order ?? null;
  if (order !== null) {
    const what = {
      request: field(order, "request"),
      agents: field(order, "agents"),
      sha256: field(order, "sha256"),
      cancelHash: field(order, "cancelHash"),
    };
    if (!orderForOk(what)) return reply(400);
    if (trainingOpen(ctx)) buyUrl = await trainingBuyUrl(ctx, customer, what);
  }

  const upload = body.upload ?? null;
  if (upload !== null) {
    const text = field(upload, "package");
    if (typeof text !== "string") return reply(400);
    const [row] = await wanted(field(upload, "request"));
    if (!row) return reply(402, { error: "This training is not paid." });
    const inside = field(jsonDecode(text), "agents");
    if (
      (await sha256Hex(text)) !== row.package_sha256 ||
      !Array.isArray(inside) ||
      inside.length !== intOf(row.agents)
    )
      return reply(409, {
        error: "This is not the package that was paid for.",
      });
    if (!row.received_at) {
      const agreedVersion = field(upload, "agreedVersion");
      const agreedAt = field(upload, "agreedAt");
      const { status } = await boardPost(
        ctx,
        ctx.text("intake_url").replace(/\/intake\/app$/, "/intake/training"),
        phpJson(
          {
            ...boardOrder(row),
            sha256: str(row.package_sha256),
            package: text,
            agreedVersion:
              typeof agreedVersion === "string" ? agreedVersion : "",
            agreedAt: typeof agreedAt === "string" ? agreedAt : "",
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

  const cancel = body.cancel ?? null;
  if (cancel !== null) {
    const secret = field(cancel, "secret");
    const hash =
      typeof secret === "string" && secret.length <= 200
        ? await sha256Hex(secret)
        : "";
    // Every subscription of this request: one paid twice must not go on charging.
    const rows = (await wanted(field(cancel, "request"))).filter((row) =>
      hashEquals(str(row.cancel_hash), hash),
    );
    if (rows.length === 0) return reply(404);
    for (const row of rows) {
      if (row.status === "ending") continue;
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
    buyUrl,
    orders: orders.map((row) => ({
      request: str(row.request_id),
      agents: intOf(row.agents),
      // A payment that failed is Stripe's to try again; the service goes on until it gives up.
      status: row.status === "past_due" ? "active" : str(row.status),
      orderedAt: isoC(intOf(row.ordered_at)),
      paidUntil: row.paid_until ? isoC(intOf(row.paid_until)) : null,
      sha256: str(row.package_sha256),
      received: Boolean(row.received_at),
    })),
  });
}
