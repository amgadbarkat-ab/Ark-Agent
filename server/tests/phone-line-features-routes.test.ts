/**
 * Settings → Phone line, "Allow outgoing calls" (v0.1.72): off by default, for administrators only.
 */
import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { AppVariables } from "../src/auth/guards";
import { createPhoneLineRoutes } from "../src/phone-line/routes";
import type {
  PhoneFeatures,
  PhoneLineService,
} from "../src/phone-line/service";

function app(role: "admin" | "user") {
  const state: PhoneFeatures = { outgoingCalls: false, approvalCalls: false };
  const changed: [string, Partial<PhoneFeatures>][] = [];
  const phoneLine = {
    allowed: async () => true,
    settings: async () => null,
    lines: async () => [],
    features: async () => ({ ...state }),
    setFeatures: async (actor: string, patch: Partial<PhoneFeatures>) => {
      changed.push([actor, patch]);
      Object.assign(state, patch);
      return { ...state };
    },
  } as unknown as PhoneLineService;
  const routes = createPhoneLineRoutes({
    phoneLine,
    requireUser: async (context, next) => {
      context.set("actor", { id: "u1", role } as never);
      await next();
    },
  });
  const root = new Hono<{ Variables: AppVariables }>();
  root.route("/api/phone-line", routes);
  return { root, changed };
}

describe("allowing outgoing calls", () => {
  test("is off by default, and shown with the line's settings", async () => {
    const { root } = app("admin");
    expect(await (await root.request("/api/phone-line")).json()).toMatchObject({
      features: { outgoingCalls: false },
    });
  });

  test("an administrator switches it on", async () => {
    const { root, changed } = app("admin");
    const response = await root.request("/api/phone-line/features", {
      method: "PUT",
      body: JSON.stringify({ outgoingCalls: true }),
      headers: { "content-type": "application/json" },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      features: { outgoingCalls: true },
    });
    expect(changed).toEqual([["u1", { outgoingCalls: true }]]);
  });

  test("nobody else can", async () => {
    const { root, changed } = app("user");
    const response = await root.request("/api/phone-line/features", {
      method: "PUT",
      body: JSON.stringify({ outgoingCalls: true }),
      headers: { "content-type": "application/json" },
    });
    expect(response.status).toBe(403);
    expect(changed).toEqual([]);
  });
});
