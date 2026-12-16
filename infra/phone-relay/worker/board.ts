/**
 * The Control Board's read-only door (`GET /board/lines`; Amgad 4 Dec 2026: every function shown on
 * the board). It answers only with BOARD_TOKEN, a token of its own that opens nothing else: not
 * ADMIN_TOKEN, and a BOARD_TOKEN set to the admin token is refused, so the board can never act on a
 * line. Changing a line stays the CLI's (`cli.ts`), which the relay refuses during a live call.
 *
 * What it tells is only what the board shows: each line's name, number, carrier, the host part of
 * its SIP address (the user part is what lets a call in, so it never leaves), the customer it is
 * billed to, and whether a fallback is set (not the number).
 */
import { type Line, sameText, sha256HexWeb } from "../core";

export type BoardLine = {
  name: string;
  number: string;
  provider: NonNullable<Line["provider"]>;
  sipDomain: string | null;
  billed: string | null;
  fallback: boolean;
};

/** A line as the board may see it. */
export function boardLine(line: Line): BoardLine {
  const domain = line.sip?.split("@")[1];
  return {
    name: line.name,
    number: line.number,
    provider: line.provider ?? "twilio",
    sipDomain: domain ? domain : null,
    billed: line.customerId ? line.customerId : null,
    fallback: Boolean(line.fallback),
  };
}

/** Whether the request carries BOARD_TOKEN (sha256, then compared in constant time). */
export async function boardAllowed(
  request: Request,
  env: { BOARD_TOKEN?: string; ADMIN_TOKEN?: string },
): Promise<boolean> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const expected = env.BOARD_TOKEN?.trim();
  if (!expected || !token) return false;
  const admin = env.ADMIN_TOKEN?.trim();
  if (
    admin &&
    sameText(await sha256HexWeb(expected), await sha256HexWeb(admin))
  )
    return false;
  return sameText(await sha256HexWeb(token), await sha256HexWeb(expected));
}

/** `GET /board/lines`: 404 for anything but GET with BOARD_TOKEN. */
export async function boardLines(
  request: Request,
  env: { BOARD_TOKEN?: string; ADMIN_TOKEN?: string },
  lines: () => Promise<Line[]>,
): Promise<Response> {
  if (request.method !== "GET" || !(await boardAllowed(request, env)))
    return new Response("Not found.", { status: 404 });
  return Response.json(
    { v: 1, lines: (await lines()).map(boardLine) },
    { headers: { "cache-control": "no-store" } },
  );
}
