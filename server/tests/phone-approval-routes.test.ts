/**
 * Phone approval's screen (v0.1.72): listed once the business's phone line is set up, not only by an
 * environment variable; an administrator switches it on; it rings through the line once on.
 *
 * Amgad's test, 15 Dec 2026 (#56): "Phone approval is off… An administrator turns it on", and no
 * switch anywhere. The switch is the administrator's, under Admin, then Phone approval: it says
 * whether it can be turned on and what it needs; everyone else is told who can turn it on.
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
    administrators: async () => ["Maria Papadopoulou"],
    callAbout: async () => ({ refused: "off" }),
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

  test("an administrator's switch, under Admin: off by default, and on once switched (#56)", async () => {
    const t = app({ role: "admin", ready: true });
    const first = await t.call("GET", "/switch");
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ on: false, ready: true });
    expect(await (await t.call("GET", "/settings")).json()).toMatchObject({
      provider: "off",
      canSwitch: true,
    });
    const switched = await t.call("PUT", "/switch", { on: true });
    expect(switched.status).toBe(200);
    expect(await (await t.call("GET", "/switch")).json()).toEqual({
      on: true,
      ready: true,
    });
    expect(await (await t.call("GET", "/settings")).json()).toMatchObject({
      provider: "phone-line",
    });
  });

  test("without a phone line the administrator's switch is there, and says it cannot be turned on yet (#56)", async () => {
    const t = app({ role: "admin", ready: false });
    const shown = await t.call("GET", "/switch");
    expect(shown.status).toBe(200);
    expect(await shown.json()).toEqual({ on: false, ready: false });
    const refused = await t.call("PUT", "/switch", { on: true });
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toBe(
      "Phone approval rings through the business's phone line. Buy phone answering and set up the line under Settings, then Connect your Data, then Phone line, first.",
    );
  });

  test("anyone else is told it is off and who can turn it on, and cannot switch it (#56)", async () => {
    const t = app({ role: "user", ready: true });
    const off = await t.call("GET", "/settings");
    expect(off.status).toBe(200);
    expect(await off.json()).toMatchObject({
      provider: "off",
      canSwitch: false,
      administrators: ["Maria Papadopoulou"],
    });
    expect((await t.call("GET", "/switch")).status).toBe(403);
    expect((await t.call("PUT", "/switch", { on: true })).status).toBe(403);
    t.state.on = true;
    const shown = await t.call("GET", "/settings");
    expect(shown.status).toBe(200);
    expect(await shown.json()).toMatchObject({
      provider: "phone-line",
      canSwitch: false,
    });
  });

  test("a call refused because it is off names the real switch (#56)", async () => {
    const t = app({ role: "user", ready: true });
    const refused = await t.call("POST", "/call/apr_1");
    expect(refused.status).toBe(409);
    expect((await refused.json()).error).toBe(
      "Phone approval is off. An administrator turns it on under Admin, then Phone approval.",
    );
  });

  test("the simulated mount (PHONE_APPROVAL_ENABLED) still works without a line", async () => {
    const t = app({ role: "user", ready: false, simulated: true });
    expect(await (await t.call("GET", "/settings")).json()).toMatchObject({
      provider: "simulated",
    });
  });
});
