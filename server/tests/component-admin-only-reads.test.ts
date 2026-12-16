import { describe, expect, test } from "bun:test";
import type { MiddlewareHandler } from "hono";
import { Hono } from "hono";
import type { AppVariables } from "../src/auth/guards";
import { createComponentRoutes } from "../src/components/routes";
import type { ComponentStore } from "../src/components/store";

/**
 * The Activity report reads this install's whole audit trail: every employee's action counts, and
 * the reasons recent requests were refused. That trail is the administrator's (Admin, then Audit).
 * With the report's reads allowed by default (Amgad's test, 16 Dec 2026), a staff sub-profile must
 * still not read it through the report (Security Engineer, v0.1.73, finding 1).
 */

function harness(role: "admin" | "user") {
  const called: string[] = [];
  const store = {
    decide: async () => ({ allowed: true as const, description: "Published." }),
    mayCall: async () => true,
    callFunction: async (functionName: string) => {
      called.push(functionName);
      return { rows: [] };
    },
  } as unknown as ComponentStore;
  const signedIn: MiddlewareHandler<{ Variables: AppVariables }> = async (
    context,
    next,
  ) => {
    context.set("actor", { id: "u1", email: "someone@openbot.test", role });
    return next();
  };
  const app = new Hono().route(
    "/components",
    createComponentRoutes(store, signedIn, undefined, async () => true),
  );
  const post = async (path: string, body: unknown) => {
    const response = await app.request(
      `http://t/components/showActivityReport/${path}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    return (await response.json()) as { allowed?: boolean; reason?: string };
  };
  return { post, called };
}

describe("reads of the whole install's trail are an administrator's", () => {
  for (const fn of ["botActivity", "recentRefusals"]) {
    test(`${fn}: a staff member is refused, and nothing is read`, async () => {
      const { post, called } = harness("user");
      const call = await post("call", { function: fn, agentId: "secretary" });
      expect(call.allowed).toBe(false);
      expect(call.reason).toContain("Only an administrator");
      expect(called).toEqual([]);
      const decision = await post("decision", {
        agentId: "secretary",
        functions: [fn],
      });
      expect(decision.allowed).toBe(false);
    });

    test(`${fn}: an administrator reads it`, async () => {
      const { post, called } = harness("admin");
      const call = await post("call", { function: fn, agentId: "secretary" });
      expect(call.allowed).toBe(true);
      expect(called).toEqual([fn]);
    });
  }
});
