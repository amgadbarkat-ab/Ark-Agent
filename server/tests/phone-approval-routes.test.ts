/**
 * Phone approval's screen (v0.1.72): listed once the business's phone line is set up, not only by an
 * environment variable; an administrator switches it on; it rings through the line once on.
 */
import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { AppVariables } from "../src/auth/guards";
import { createPhoneRoutes } from "../src/phone/routes";
import type { PhoneApprovals } from "../src/phone/service";

function app(options: {
  role: "admin" | "user";
  ready: boolean;
  simulated?: boolean;
}) {
  const state = { on: false };
  const phone = {
    settings: async () => ({ phone: null, hasPin: false, agentIds: [] }),
  } as unknown as PhoneApprovals;
  const routes = createPhoneRoutes({
    phone,
    requireUser: async (context, next) => {
      context.set("actor", { id: "u1", role: options.role } as never);
      await next();
    },
    approvalCalls: {
      ready: async () => options.ready,
      on: async () => options.ready && state.on,
      set: async (_actor, on) => {
        state.on = on;
        return on;
      },
    },
    simulated: options.simulated ?? false,
  });
  const root = new Hono<{ Variables: AppVariables }>();
  root.route("/api/phone-approval", routes);
  const call = (method: string, path: string, body?: unknown) =>
    root.request(`/api/phone-approval${path}`, {
      method,
      ...(body
        ? {
            body: JSON.stringify(body),
            headers: { "content-type": "application/json" },
          }
        : {}),
    });
  return { call, state };
}

describe("phone approval's settings", () => {
  test("not there without a phone line (and without the simulated mount)", async () => {
    const t = app({ role: "admin", ready: false });
    expect((await t.call("GET", "/settings")).status).toBe(404);
  });

  test("an administrator sees it once the line is set up, with a real switch, off by default", async () => {
    const t = app({ role: "admin", ready: true });
    const first = await t.call("GET", "/settings");
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({
      provider: "off",
      approvalCalls: { on: false },
    });
    const switched = await t.call("PUT", "/switch", { on: true });
    expect(switched.status).toBe(200);
    expect(await (await t.call("GET", "/settings")).json()).toMatchObject({
      provider: "phone-line",
      approvalCalls: { on: true },
    });
  });

  test("anyone else sees it only once it is on, and cannot switch it", async () => {
    const t = app({ role: "user", ready: true });
    expect((await t.call("GET", "/settings")).status).toBe(404);
    expect((await t.call("PUT", "/switch", { on: true })).status).toBe(403);
    t.state.on = true;
    const shown = await t.call("GET", "/settings");
    expect(shown.status).toBe(200);
    expect(await shown.json()).toMatchObject({
      provider: "phone-line",
      approvalCalls: null,
    });
  });

  test("the simulated mount (PHONE_APPROVAL_ENABLED) still works without a line", async () => {
    const t = app({ role: "user", ready: false, simulated: true });
    expect(await (await t.call("GET", "/settings")).json()).toMatchObject({
      provider: "simulated",
    });
  });
});
