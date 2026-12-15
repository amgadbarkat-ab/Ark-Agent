import { describe, expect, test } from "bun:test";
import { blackarkTeamBilling } from "../src/accounts/team-billing";
import type { Database } from "../src/db/client";

/**
 * What the app sends blackark.uk/checkin/team/ (Amgad, 24 Nov 2026). A removal is marked as one, so
 * blackark.uk never raises what is bought when the team shrinks (Security Engineer, M1).
 */
const identity = {
  customerId: "demo-shop",
  installId: "7e8f9012-0000-4000-8000-0000000000e1",
  proof: { kind: "profile" },
};

function client() {
  const bodies: Record<string, unknown>[] = [];
  const send = (async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({ paid: 1, status: "active", checkoutUrl: null });
  }) as unknown as typeof fetch;
  const billing = blackarkTeamBilling({} as Database, {
    send,
    identity: async () => identity,
  });
  return { billing, bodies };
}

describe("the team's billing at blackark.uk", () => {
  test("a removal is sent with shrink: true", async () => {
    const { billing, bodies } = client();
    await billing.request(2, undefined, { shrink: true });
    expect(bodies[0]).toMatchObject({ quantity: 2, shrink: true });
  });

  test("any other request carries no shrink", async () => {
    const { billing, bodies } = client();
    await billing.request(3);
    expect(bodies[0]).toMatchObject({ quantity: 3 });
    expect("shrink" in (bodies[0] ?? {})).toBe(false);
  });
});
