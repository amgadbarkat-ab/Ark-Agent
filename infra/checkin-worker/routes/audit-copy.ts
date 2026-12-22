/**
 * POST /checkin/audit-copy/ (audit-copy/index.php): the off-site copy of the Control Board's audit
 * log, append-only. Only a batch that continues the copy is taken: each entry's hash recomputed here,
 * an entry kept already must come again the same, and the new ones are written in one D1 batch (the
 * table's own UNIQUE keys refuse a second writer that continues from the same entry).
 */

import { sha256Hex } from "../crypto";
import {
  answer,
  bodyRaw,
  type Ctx,
  JSON_HEADERS,
  NO_INDEX,
  type Param,
} from "../ctx";
import { now } from "../lib";
import { isArray, isInt, jsonDecode, phpJson, type Row } from "../php";
import { signedAnswer, signedRequest, takeNonce } from "./export";

const HEADERS = { ...JSON_HEADERS, ...NO_INDEX };
const MAX_BODY = 2097152;
const MAX_ENTRIES = 2000;
const GENESIS = "0".repeat(64);
const refuse = (status: number, message: string) =>
  answer(status, phpJson({ error: message }), HEADERS);

/** The same bytes as the board's JSON.stringify of the hashed fields. */
async function entryHash(prev: string, row: Row): Promise<string> {
  const fields = [
    row.id,
    row.at,
    row.actor,
    row.role,
    row.action,
    row.target,
    row.outcome,
    row.detail,
  ];
  return sha256Hex(
    `${prev}\n${phpJson(fields, { slashes: true, unicode: true, lineTerminators: true })}`,
  );
}

function validRow(row: unknown): Row | null {
  if (!isArray(row) || Array.isArray(row)) return null;
  const bytes = (v: unknown) => new TextEncoder().encode(String(v)).length;
  const text = (v: unknown, max: number) =>
    typeof v === "string" && bytes(v) <= max;
  const textOrNull = (v: unknown, max: number) =>
    v === null || v === undefined ? v === null : text(v, max);
  const hex = (v: unknown) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
  if (
    !isInt(row.id) ||
    row.id < 1 ||
    !text(row.at, 40) ||
    !textOrNull(row.actor ?? null, 200) ||
    !textOrNull(row.role ?? null, 40) ||
    !text(row.action, 200) ||
    !textOrNull(row.target ?? null, 400) ||
    !(row.outcome === "ok" || row.outcome === "refused") ||
    !textOrNull(row.detail ?? null, 2000) ||
    !hex(row.prev_hash) ||
    !hex(row.hash)
  ) {
    return null;
  }
  return {
    ...row,
    actor: row.actor ?? null,
    role: row.role ?? null,
    target: row.target ?? null,
    detail: row.detail ?? null,
  };
}

export async function auditCopy(request: Request, ctx: Ctx): Promise<Response> {
  if (request.method !== "POST") return refuse(405, "POST only.");
  const secret = ctx.text("audit_copy_secret");
  if (secret.length < 32) return refuse(503, "Not configured.");
  const raw = await bodyRaw(request, MAX_BODY);
  if (raw === null) return refuse(413, "Too large.");
  const signed = await signedRequest(request, ctx, secret, raw.bytes, refuse);
  if (signed instanceof Response) return signed;
  const batch = jsonDecode(raw.text);
  const prevHash = isArray(batch) ? batch.prevHash : null;
  const entries = isArray(batch) ? batch.entries : null;
  if (
    typeof prevHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(prevHash) ||
    !Array.isArray(entries) ||
    entries.length > MAX_ENTRIES
  ) {
    return refuse(400, "Not an audit batch.");
  }
  if (!(await takeNonce(ctx, "audit_copy_nonces", signed.nonce)))
    return refuse(409, "Already used.");
  const db = ctx.db;
  let nextId: number;
  if (prevHash === GENESIS) {
    nextId = 1;
  } else {
    const fromId = await db.value(
      "SELECT id FROM audit_copy WHERE hash = ?",
      prevHash,
    );
    if (fromId === undefined)
      return refuse(409, "The batch does not continue the copy.");
    nextId = Number(fromId) + 1;
  }
  let prev = prevHash;
  const inserts: Array<[string, ...Param[]]> = [];
  const received = now(ctx);
  for (const entry of entries) {
    const row = validRow(entry);
    if (
      row === null ||
      row.id !== nextId ||
      row.prev_hash !== prev ||
      (await entryHash(prev, row)) !== row.hash
    ) {
      const id =
        isArray(entry) && entry.id !== undefined && entry.id !== null
          ? String(entry.id)
          : "?";
      return refuse(
        409,
        `Entry ${row ? String(row.id) : id} does not follow from the one before.`,
      );
    }
    const kept = await db.value(
      "SELECT hash FROM audit_copy WHERE id = ?",
      row.id as number,
    );
    if (kept !== undefined) {
      if (kept !== row.hash) {
        return refuse(
          409,
          `Entry ${row.id} is kept already, differently: the copy is not rewritten.`,
        );
      }
    } else {
      inserts.push([
        "INSERT INTO audit_copy (id, at, actor, role, action, target, outcome, detail, prev_hash, hash, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        row.id as number,
        row.at as string,
        row.actor as string | null,
        row.role as string | null,
        row.action as string,
        row.target as string | null,
        row.outcome as string,
        row.detail as string | null,
        row.prev_hash as string,
        row.hash as string,
        received,
      ]);
    }
    prev = row.hash as string;
    nextId += 1;
  }
  try {
    if (inserts.length) await db.batch(inserts);
  } catch (error) {
    ctx.log(
      `ark-audit-copy: not stored: ${error instanceof Error ? error.message : error}`,
    );
    return refuse(500, "Not stored.");
  }
  const lastId =
    nextId > 1 ? nextId - 1 : await db.value("SELECT MAX(id) FROM audit_copy");
  const text = phpJson({
    stored: inserts.length,
    lastId: lastId === null || lastId === undefined ? null : Number(lastId),
  });
  return signedAnswer(ctx, 200, text, signed.nonce, secret, HEADERS);
}
