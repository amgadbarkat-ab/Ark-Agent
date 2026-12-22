/**
 * POST /checkin/servers/ (servers/index.php): Ark Private Server for the app: the tiers, this
 * customer's latest order (its address, model and key once ready, to the paying install only) and
 * a signed buy link.
 */
import {
  bodyText,
  type Ctx,
  JSON_HEADERS,
  jsonOrEmpty,
  NO_INDEX,
} from "../ctx";
import {
  addressAllowed,
  buyUrl,
  intOf,
  paidOrRecent,
  serverCatalogue,
} from "../lib";
import {
  CUSTOMER_ID,
  INSTALL_ID,
  isArray,
  isoC,
  jsonDecode,
  type Row,
  str,
} from "../php";

const HEADERS = { ...JSON_HEADERS, ...NO_INDEX };
const reply = (status: number, body: Record<string, unknown> = {}) =>
  jsonOrEmpty(status, body, HEADERS);

export async function servers(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST") return reply(405);
  const raw = await bodyText(request, 1048576);
  const body = raw === null ? null : jsonDecode(raw);
  if (!isArray(body)) return reply(400);
  const customer = str(body.customerId ?? "");
  const install = str(body.installId ?? "");
  if (!CUSTOMER_ID.test(customer)) return reply(400);
  if (!INSTALL_ID.test(install)) return reply(403);
  const db = ctx.db;
  await db.run("DELETE FROM servers_requests WHERE at < ?", ctx.time() - 3600);
  const count = Number(
    await db.value(
      "SELECT COUNT(*) FROM servers_requests WHERE install_id = ?",
      install,
    ),
  );
  if (count >= ctx.num("servers_per_install_per_hour", 60)) return reply(429);
  await db.run(
    "INSERT INTO servers_requests (install_id, at) VALUES (?, ?)",
    install,
    ctx.time(),
  );
  if (
    !(await addressAllowed(
      ctx,
      "servers",
      ctx.num("servers_per_address_per_hour", 240),
    ))
  )
    return reply(429);
  if (!(await paidOrRecent(ctx, body.proof ?? null, customer)))
    return reply(403);
  const tiers = Object.entries(serverCatalogue()).map(([id, entry]) => ({
    id,
    name: entry.name,
    cpu: entry.cpu,
    memory: entry.memory,
    gpu: entry.gpu,
    storage: entry.storage,
    modelSize: entry.modelSize,
    models: entry.models,
    monthlyCents: entry.monthlyCents,
    activationCents: entry.activationCents,
  }));
  const row = await db.first<Row>(
    "SELECT * FROM private_servers WHERE customer_id = ? ORDER BY ordered_at DESC LIMIT 1",
    customer,
  );
  let order: Row | null = null;
  if (row) {
    const ready = row.status === "ready";
    order = {
      tier: row.tier,
      status: row.status,
      orderedAt: isoC(intOf(row.ordered_at)),
      paidUntil: row.paid_until ? isoC(intOf(row.paid_until)) : null,
      readyAt: ready && row.ready_at ? isoC(intOf(row.ready_at)) : null,
      baseUrl: ready ? row.base_url : null,
      model: ready ? row.model : null,
      apiKey: ready ? row.api_key : null,
    };
  }
  return reply(200, {
    tiers,
    order,
    buyUrl: await buyUrl(ctx, customer, "&server="),
  });
}
