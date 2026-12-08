import { describe, expect, test } from "bun:test";
import { firstGate, GATE_ORDER, type Gate } from "./gates";

type Unmet = Record<Gate, boolean>;

function checksFor(unmet: Unmet) {
  return {
    "/accept-terms": () => unmet["/accept-terms"],
    "/onboarding": () => unmet["/onboarding"],
    "/new-password": async () => unmet["/new-password"],
    "/activate": async () => unmet["/activate"],
  };
}

/** Every combination of the four steps, done or not. */
function everyCombination(): Unmet[] {
  return Array.from({ length: 16 }, (_, bits) => ({
    "/accept-terms": (bits & 1) !== 0,
    "/onboarding": (bits & 2) !== 0,
    "/new-password": (bits & 4) !== 0,
    "/activate": (bits & 8) !== 0,
  }));
}

/**
 * Where the router ends up from `start`: the signed-in guard sends a person to the first unfinished
 * step, and each step's own screen sends them home once its step is done (as the routes do).
 */
async function settle(start: string, unmet: Unmet) {
  const seen: string[] = [start];
  let at = start;
  for (let hop = 0; hop < 10; hop++) {
    const gate = await firstGate(checksFor(unmet));
    let next = at;
    if (gate && at !== gate) next = gate;
    else if (
      (GATE_ORDER as readonly string[]).includes(at) &&
      !unmet[at as Gate]
    )
      next = "/";
    if (next === at) return { at, seen };
    at = next;
    seen.push(at);
  }
  throw new Error(`Too many redirects: ${seen.join(" -> ")}`);
}

describe("the steps after sign-in", () => {
  test("in order: terms, onboarding, own password, activation", () => {
    expect(GATE_ORDER).toEqual([
      "/accept-terms",
      "/onboarding",
      "/new-password",
      "/activate",
    ]);
  });

  test("the first unfinished one is the only place to go", async () => {
    expect(
      await firstGate(
        checksFor({
          "/accept-terms": true,
          "/onboarding": false,
          "/new-password": false,
          "/activate": true,
        }),
      ),
    ).toBe("/accept-terms");
    expect(
      await firstGate(
        checksFor({
          "/accept-terms": false,
          "/onboarding": false,
          "/new-password": false,
          "/activate": true,
        }),
      ),
    ).toBe("/activate");
    expect(
      await firstGate(
        checksFor({
          "/accept-terms": false,
          "/onboarding": false,
          "/new-password": false,
          "/activate": false,
        }),
      ),
    ).toBeNull();
  });

  test("a later check is not asked while an earlier step is unfinished", async () => {
    let askedActivation = false;
    await firstGate({
      "/accept-terms": () => true,
      "/onboarding": () => false,
      "/new-password": () => false,
      "/activate": () => {
        askedActivation = true;
        return true;
      },
    });
    expect(askedActivation).toBe(false);
  });

  /*
   * Amgad, 8 Dec 2026: ArkAgent reinstalled with its files removed, so the terms were to be accepted
   * and the install activated again. The terms screen sent him to Activate and Activate sent him
   * back: "Too many redirects", and before that a Sign in button that seemed to do nothing.
   */
  test("never a loop, whatever is unfinished and wherever it starts", async () => {
    for (const unmet of everyCombination()) {
      for (const start of ["/", ...GATE_ORDER]) {
        const { at } = await settle(start, unmet);
        const expected = GATE_ORDER.find((gate) => unmet[gate]) ?? "/";
        expect({ start, unmet, at }).toEqual({ start, unmet, at: expected });
      }
    }
  });
});
