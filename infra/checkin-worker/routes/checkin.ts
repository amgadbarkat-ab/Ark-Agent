/**
 * POST /checkin/ (index.php): one install's daily check-in (#109). The same body as ever: customerId,
 * installId, version, status, daysLeft, endsAt, employees, proof; the counts from v0.1.49 (people,
 * activePeople7d, conversations7d, phoneLine, os). 204 when stored, 400 for anything else in the body,
 * 403 when the proof is wrong (or missing while `require_proof` is on), 429 when the same install
 * checked in moments ago or the receiver is full.
 */

import { base64urlText } from "../crypto";
import {
  answer,
  bodyRaw,
  type Ctx,
  JSON_HEADERS,
  SECURITY_HEADERS,
} from "../ctx";
import {
  decodePayload,
  installProofOk,
  licenceSeen,
  noteLicenceKey,
  now,
  phonePost,
  proofOk,
} from "../lib";
import {
  CUSTOMER_ID,
  field,
  isArray,
  isEmail,
  isInt,
  jsonDecode,
  phpJson,
  str,
  strtotime,
} from "../php";

const ALLOWED = [
  "customerId",
  "installId",
  "version",
  "status",
  "daysLeft",
  "endsAt",
  "employees",
  "proof",
  "people",
  "activePeople7d",
  "conversations7d",
  "phoneLine",
  "os",
];

function refuse(
  status: number,
  message: string,
  extra: Record<string, string> = {},
): Response {
  return answer(status, phpJson({ error: message }), {
    ...SECURITY_HEADERS,
    ...JSON_HEADERS,
    ...extra,
  });
}

export async function checkin(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST")
    return refuse(405, "Only POST.", { Allow: "POST" });
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > 700000) return refuse(413, "Too large.");
  const raw = await bodyRaw(request, 700000);
  if (raw === null) return refuse(413, "Too large.");
  const body = jsonDecode(raw.text);
  if (!isArray(body)) return refuse(400, "Not a check-in.");
  const keys = Array.isArray(body)
    ? body.map((_, i) => String(i))
    : Object.keys(body as object);
  for (const key of keys)
    if (!ALLOWED.includes(key)) return refuse(400, "Not a check-in.");
  const b = body as Record<string, unknown>;
  const customerId = b.customerId ?? null;
  const installId = b.installId ?? null;
  const version = b.version ?? null;
  const status = b.status ?? null;
  const daysLeft = b.daysLeft ?? null;
  const endsAt = b.endsAt ?? null;
  const employees = b.employees ?? null;
  const people = b.people ?? null;
  const activePeople = b.activePeople7d ?? null;
  const conversations = b.conversations7d ?? null;
  const phoneLine = b.phoneLine ?? null;
  const os = b.os ?? null;
  const count = (value: unknown, max: number) =>
    value === null || (isInt(value) && value >= 0 && value <= max);
  const valid =
    typeof customerId === "string" &&
    CUSTOMER_ID.test(customerId) &&
    typeof installId === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      installId,
    ) &&
    typeof version === "string" &&
    /^[0-9A-Za-z.+-]{1,40}$/.test(version) &&
    typeof status === "string" &&
    ["trial", "ended", "paid"].includes(status) &&
    isInt(daysLeft) &&
    daysLeft >= 0 &&
    daysLeft <= 10000 &&
    (endsAt === null ||
      (typeof endsAt === "string" &&
        new TextEncoder().encode(endsAt).length <= 40 &&
        strtotime(endsAt) !== null)) &&
    (employees === null ||
      (isInt(employees) && employees >= 0 && employees <= 1000)) &&
    count(people, 10000) &&
    count(activePeople, 10000) &&
    count(conversations, 1000000) &&
    (activePeople === null ||
      people === null ||
      (activePeople as number) <= (people as number)) &&
    (phoneLine === null || typeof phoneLine === "boolean") &&
    (os === null || ["windows", "macos", "linux"].includes(os as string));
  if (!valid) return refuse(400, "Not a check-in.");
  const install = (installId as string).toLowerCase();
  const customer = customerId as string;

  // An install that was here moments ago is answered before its proof is checked (v0.1.78); checked
  // again below, in the step that stores it.
  const minimumGap = ctx.num("rate_limit_seconds", 300);
  const momentsAgo = () =>
    refuse(429, "This install checked in a moment ago.", {
      "Retry-After": String(minimumGap),
    });
  const seenAt = await ctx.db.value(
    "SELECT last_seen FROM installs WHERE install_id = ?",
    install,
  );
  if (
    typeof seenAt === "string" &&
    ctx.time() - (strtotime(seenAt) ?? 0) < minimumGap
  )
    return momentsAgo();

  let verified = 0;
  let signedProfileText: string | null = null;
  let signedCodeText: string | null = null;
  if (Object.hasOwn(b, "proof")) {
    const proof = b.proof;
    // Before v0.1.72 the proof is the bare signed profile, with no kind.
    const hasKind = isArray(proof) && Object.hasOwn(proof, "kind");
    const ok = hasKind
      ? await installProofOk(ctx, proof, customer)
      : await proofOk(ctx, proof, customer);
    if (!ok)
      return refuse(403, "The proof is not BlackArk's for this customer.");
    verified = 1;
    const isProfile = !hasKind || field(proof, "kind") === "profile";
    signedProfileText = isProfile ? str(field(proof, "profile")) : null;
    signedCodeText = !isProfile ? str(field(proof, "payload")) : null;
  } else if (ctx.cfg("require_proof", true)) {
    return refuse(403, "A signed trial profile is required.");
  }

  const db = ctx.db;
  try {
    const existing = await db.first<{ last_seen: string }>(
      "SELECT last_seen FROM installs WHERE install_id = ?",
      install,
    );
    const at = now(ctx);
    if (
      existing &&
      ctx.time() - (strtotime(existing.last_seen) ?? 0) < minimumGap
    ) {
      return momentsAgo();
    }
    const line = phoneLine === null ? null : phoneLine ? 1 : 0;
    if (!existing) {
      const installs = Number(await db.value("SELECT COUNT(*) FROM installs"));
      if (installs >= ctx.num("max_installs", 2000))
        return refuse(429, "This receiver is full.");
      await db.run(
        `INSERT INTO installs
          (install_id, customer_id, version, status, days_left, ends_at, employees, verified, first_seen, last_seen, checkins,
           people, active_people_7d, conversations_7d, phone_line, os)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
        install,
        customer,
        version as string,
        status as string,
        daysLeft as number,
        endsAt as string | null,
        employees as number | null,
        verified,
        at,
        at,
        people as number | null,
        activePeople as number | null,
        conversations as number | null,
        line,
        os as string | null,
      );
    } else {
      await db.run(
        `UPDATE installs SET customer_id = ?, version = ?, status = ?, days_left = ?,
          ends_at = ?, employees = ?, verified = ?, last_seen = ?, checkins = checkins + 1,
          people = ?, active_people_7d = ?, conversations_7d = ?, phone_line = ?, os = ? WHERE install_id = ?`,
        customer,
        version as string,
        status as string,
        daysLeft as number,
        endsAt as string | null,
        employees as number | null,
        verified,
        at,
        people as number | null,
        activePeople as number | null,
        conversations as number | null,
        line,
        os as string | null,
        install,
      );
    }
  } catch (error) {
    ctx.log(`ark-checkin: ${error instanceof Error ? error.message : error}`);
    return refuse(500, "The check-in could not be stored.");
  }

  if (signedCodeText !== null) {
    try {
      // Which key signed it, old or new, for the board's count before the old key is dropped.
      await noteLicenceKey(ctx, install, b.proof);
      await licenceSeen(ctx, customer, signedCodeText);
    } catch (error) {
      ctx.log(
        `ark-checkin: licence seen not stored: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  // A prepaid phone balance in the signed trial file (Amgad, 15 Dec 2026): credited once per customer.
  if (signedProfileText !== null) {
    const signedProfile =
      decodePayload(signedProfileText) ??
      jsonDecode(base64urlText(signedProfileText) ?? "");
    const prepaid = field(signedProfile, "phonePrepaid");
    const mils = field(prepaid, "mils");
    if (isInt(mils) && mils > 0 && mils <= 10000000) {
      try {
        if (
          await phonePost(
            ctx,
            customer,
            `trial-prepaid:${customer}`,
            "trial_prepaid",
            0,
            mils,
          )
        ) {
          const email = field(prepaid, "email");
          const country = str(field(prepaid, "country") ?? "").toUpperCase();
          if (
            typeof email === "string" &&
            new TextEncoder().encode(email).length <= 254 &&
            isEmail(email)
          ) {
            await db.run(
              "UPDATE phone_accounts SET email = COALESCE(email, ?) WHERE customer_id = ?",
              email,
              customer,
            );
          }
          if (/^[A-Z]{2}$/.test(country)) {
            await db.run(
              "UPDATE phone_accounts SET country = COALESCE(country, ?) WHERE customer_id = ?",
              country,
              customer,
            );
          }
        }
      } catch (error) {
        ctx.log(
          `ark-checkin: prepaid phone balance not credited: ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }
  return answer(204, null, SECURITY_HEADERS);
}
