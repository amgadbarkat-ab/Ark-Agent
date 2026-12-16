/**
 * The Control Board's read-only door on the relay (`GET /board/lines`, Amgad 4 Dec 2026: every
 * function shown on the board). Its own token, BOARD_TOKEN, opens only this; ADMIN_TOKEN does not
 * open it, and it opens nothing of `/admin/*`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { adminToken, demoLine, setup } from "./harness";

const boardToken = "board-token-for-tests-0123456789";
const sipUser = "a1b2c3d4e5f6a7b8c9d0";

const made: ReturnType<typeof setup>[] = [];
afterEach(() => {
  for (const t of made.splice(0)) t.stop();
});
function fresh(env: Record<string, string> = { BOARD_TOKEN: boardToken }) {
  const t = setup({ billing: false, env });
  made.push(t);
  const board = (token?: string, method = "GET") =>
    t.relay("/board/lines", {
      method,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  return { ...t, board };
}

describe("GET /board/lines", () => {
  test("answers every line with its carrier, the SIP domain only, the customer and whether a fallback is set", async () => {
    const t = fresh();
    await t.admin("add", { line: demoLine });
    await t.admin("add", {
      line: {
        name: "telnyx-shop",
        number: "+302107654321",
        tokenSha256: "1".repeat(64),
        provider: "telnyx",
      },
    });
    await t.admin("bill", { name: "telnyx-shop", customerId: "cust-42" });
    expect(
      (
        await t.admin("sip", {
          name: "telnyx-shop",
          sip: `${sipUser}@blackark.sip.twilio.com`,
        })
      ).status,
    ).toBe(200);

    const response = await t.board(boardToken);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({
      v: 1,
      lines: [
        {
          name: "demo-shop",
          number: "+302101234567",
          provider: "twilio",
          sipDomain: null,
          billed: null,
          fallback: true,
        },
        {
          name: "telnyx-shop",
          number: "+302107654321",
          provider: "telnyx",
          sipDomain: "blackark.sip.twilio.com",
          billed: "cust-42",
          fallback: false,
        },
      ],
    });
    // The SIP user part is the secret that lets a call in: never on the board.
    expect(text).not.toContain(sipUser);
    // Nor the fallback number, nor any token hash.
    expect(text).not.toContain("+306900000000");
    expect(text).not.toContain(demoLine.tokenSha256);
    expect(text).not.toContain("1".repeat(64));
  });

  test("answers 404 without BOARD_TOKEN set, without a token, or with a wrong one", async () => {
    const unset = fresh({});
    expect((await unset.board(boardToken)).status).toBe(404);
    expect((await unset.board("")).status).toBe(404);
    const blank = fresh({ BOARD_TOKEN: "   " });
    expect((await blank.board("")).status).toBe(404);
    const t = fresh();
    expect((await t.board()).status).toBe(404);
    expect((await t.board("wrong")).status).toBe(404);
    expect((await t.board(`${boardToken}x`)).status).toBe(404);
  });

  test("only GET: a POST is refused", async () => {
    const t = fresh();
    expect((await t.board(boardToken, "POST")).status).toBe(404);
  });

  test("ADMIN_TOKEN does not open the board's door", async () => {
    const t = fresh();
    expect((await t.board(adminToken)).status).toBe(404);
  });

  test("BOARD_TOKEN opens no admin action", async () => {
    const t = fresh();
    for (const command of [
      "add",
      "bill",
      "sip",
      "provider",
      "remove",
      "lines",
      "alerts",
    ])
      expect(
        (await t.admin(command, { line: demoLine }, boardToken)).status,
      ).toBe(404);
    // Nothing was added under the board's token.
    const { lines } = (await (await t.board(boardToken)).json()) as {
      lines: unknown[];
    };
    expect(lines).toEqual([]);
  });

  test("a BOARD_TOKEN set to the admin token is refused, so the board's token is never an admin's", async () => {
    const t = fresh({ BOARD_TOKEN: adminToken });
    expect((await t.board(adminToken)).status).toBe(404);
  });
});
