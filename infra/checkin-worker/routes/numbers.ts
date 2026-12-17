/**
 * POST /checkin/phone/numbers/ (phone/numbers/index.php): further phone numbers for the app. Each
 * number this customer ordered; a ready one carries its line token only to a proof that has not
 * ended, only when taken (`take`), and only to the one install that took it first.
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
  buyUrl,
  installProofOk,
  intOf,
  openLineToken,
  paidOrRecent,
  phoneNumberCents,
  requestAllowed,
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
const numbersAnswer = (
  status: number,
  body: Record<string, unknown> = {},
  extra: Record<string, string> = {},
) => jsonOrEmpty(status, body, { ...HEADERS, ...extra });

export async function numbers(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST")
    return numbersAnswer(405, {}, { Allow: "POST" });
  const raw = await bodyText(request, 65536);
  const body = raw === null ? null : jsonDecode(raw);
  if (!isArray(body)) return numbersAnswer(400);
  const customer = str(body.customerId ?? "");
  const install = str(body.installId ?? "");
  if (!CUSTOMER_ID.test(customer) || customer === "unverified")
    return numbersAnswer(400);
  if (!INSTALL_ID.test(install)) return numbersAnswer(403);
  if (
    !(await requestAllowed(
      ctx,
      "phone_numbers",
      install,
      ctx.num("numbers_per_install_per_hour", 60),
      ctx.num("numbers_per_address_per_hour", 240),
    ))
  ) {
    return numbersAnswer(429);
  }
  if (!(await paidOrRecent(ctx, body.proof ?? null, customer)))
    return numbersAnswer(403);
  const current = await installProofOk(ctx, body.proof ?? null, customer, 0);
  const db = ctx.db;
  const rows = await db.all<Row>(
    "SELECT * FROM phone_numbers WHERE customer_id = ? ORDER BY ordered_at, subscription_id",
    customer,
  );
  const list: Row[] = [];
  for (const row of rows) {
    const ready = row.status === "ready";
    let token: string | null = null;
    let elsewhere = false;
    const take = body.take === true;
    if (ready && row.install_id !== null && row.install_id !== install) {
      elsewhere = true;
    } else if (ready && current && take) {
      if (row.install_id === null) {
        const bind = await db.run(
          "UPDATE phone_numbers SET install_id = ?, updated_at = ? WHERE subscription_id = ? AND install_id IS NULL",
          install,
          ctx.time(),
          str(row.subscription_id),
        );
        row.install_id =
          bind.changes === 1
            ? install
            : await db.value(
                "SELECT install_id FROM phone_numbers WHERE subscription_id = ?",
                str(row.subscription_id),
              );
      }
      if (row.install_id === install)
        token = openLineToken(ctx, row.line_token);
      else elsewhere = true;
    }
    list.push({
      id: (await sha256Hex(`phone-number:${str(row.subscription_id)}`)).slice(
        0,
        16,
      ),
      status: row.status,
      number: ready ? row.number : null,
      orderedAt: isoC(intOf(row.ordered_at)),
      paidUntil: row.paid_until ? isoC(intOf(row.paid_until)) : null,
      readyAt: ready && row.ready_at ? isoC(intOf(row.ready_at)) : null,
      lineToken: token,
      elsewhere,
    });
  }
  return numbersAnswer(200, {
    monthlyCents: phoneNumberCents(ctx),
    buyUrl: await buyUrl(ctx, customer, "&number=1"),
    numbers: list,
  });
}
