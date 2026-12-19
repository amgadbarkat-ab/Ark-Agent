import type { MiddlewareHandler } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import { type AppVariables, requireAdmin } from "../auth/guards";
import {
  type ActiveCall,
  type PhoneApprovals,
  type PhoneRefusal,
  PhoneSettingsError,
} from "./service";

/**
 * Approving by phone (P2 idea 10).
 *
 * Offered where the business's phone line is set up (v0.1.72): an administrator switches approval
 * calls on (`/switch`, shown under Admin, then Phone approval: Amgad's test, 15 Dec 2026, #56), and
 * they then ring through the line. "On" needs the phone add-on, a line set up and switched on, and
 * the administrator's switch. `PHONE_APPROVAL_ENABLED=true` still mounts the simulated phone, which
 * rings inside the app, where there is no line or it is off. Where neither a line nor the simulated
 * phone is there, `/settings` answers 404 and the Settings entry is not listed; while the line is
 * there and the switch off, everyone is told it is off and who can turn it on.
 *
 * `/settings` is the person's own number, PIN and employees. `/call/:approvalId` rings them about
 * one request. `/calls` and the three call actions are the simulated phone.
 */
const REFUSALS: Record<PhoneRefusal, string> = {
  off: "Phone approval is off. An administrator turns it on under Admin, then Phone approval.",
  "not-placed":
    "The call could not be placed through the phone line. Approve it in the app.",
  "device-control":
    "Browser and computer actions are never approved by phone. Approve it in the app.",
  payment:
    "Anything that moves money is never approved by phone. Approve it in the app.",
  kind: "This kind of request is approved in the app only.",
  "not-pending": "This request is no longer waiting.",
  "off-for-employee":
    "Phone approval is not on for this digital employee. Turn it on under Settings, then Phone approval.",
  "no-settings":
    "Set your number and PIN under Settings, then Phone approval, first.",
};

const settingsBody = z.object({
  phone: z.string().max(40),
  pin: z.string().max(8).optional(),
  agentIds: z.array(z.string().max(200)).max(50),
});

/** What the app shows of a call: never the PIN, and the summary only once the PIN was right. */
function callDto(call: ActiveCall) {
  return {
    id: call.id,
    approvalId: call.approvalId,
    step: call.state.step,
    outcome: call.state.step === "ended" ? call.state.outcome : null,
    said: call.said,
    startedAt: call.startedAt.toISOString(),
  };
}

/** The administrator's switch for approval calls through the phone line. */
export type ApprovalCallSwitch = {
  /** The phone add-on is on and a line is set up: the switch can be offered. */
  ready(): Promise<boolean>;
  on(): Promise<boolean>;
  set(actorUserId: string, on: boolean): Promise<boolean>;
};

export function createPhoneRoutes(options: {
  phone: PhoneApprovals;
  requireUser: MiddlewareHandler<{ Variables: AppVariables }>;
  approvalCalls?: ApprovalCallSwitch;
  /** `PHONE_APPROVAL_ENABLED=true`: the simulated phone, where the line does not ring. */
  simulated: boolean;
}) {
  const { phone, requireUser, approvalCalls, simulated } = options;
  const routes = new Hono<{ Variables: AppVariables }>();

  /** How approval calls ring now: through the line, in the app, or not at all. */
  const mode = async (): Promise<"phone-line" | "simulated" | null> =>
    (await approvalCalls?.on().catch(() => false))
      ? "phone-line"
      : simulated
        ? "simulated"
        : null;
  const NOT_HERE = { error: "Phone approval is not offered here." };

  const lineReady = async () =>
    Boolean(await approvalCalls?.ready().catch(() => false));

  routes.get("/settings", requireUser, async (context) => {
    const ringing = await mode();
    if (!ringing && !(await lineReady())) return context.json(NOT_HERE, 404);
    const canSwitch = context.var.actor.role === "admin";
    return context.json({
      provider: ringing ?? "off",
      canSwitch,
      // Who can turn it on, for everyone else while it is off.
      administrators: ringing || canSwitch ? [] : await phone.administrators(),
      ...(await phone.settings(context.var.actor.id)),
    });
  });

  /** The administrator's switch (Admin, then Phone approval): whether it is on, and whether it can be. */
  routes.get("/switch", requireUser, async (context) => {
    const denied = requireAdmin(context);
    if (denied) return denied;
    const ready = await lineReady();
    return context.json({
      on: ready && Boolean(await approvalCalls?.on().catch(() => false)),
      ready,
    });
  });

  routes.put("/switch", requireUser, async (context) => {
    const denied = requireAdmin(context);
    if (denied) return denied;
    if (!approvalCalls || !(await lineReady()))
      return context.json(
        {
          error:
            "Phone approval rings through the business's phone line. Buy phone answering and set up the line under Settings, then Connect your Data, then Phone line, first.",
        },
        409,
      );
    const body = (await context.req.json().catch(() => null)) as {
      on?: unknown;
    } | null;
    if (typeof body?.on !== "boolean")
      return context.json({ error: "Say on or off." }, 400);
    return context.json({
      on: await approvalCalls.set(context.var.actor.id, body.on),
    });
  });

  routes.put("/settings", requireUser, async (context) => {
    const parsed = settingsBody.safeParse(
      await context.req.json().catch(() => null),
    );
    if (!parsed.success) {
      return context.json(
        { error: "Give a number, a PIN and employees." },
        400,
      );
    }
    try {
      return context.json(
        await phone.saveSettings(context.var.actor.id, {
          phone: parsed.data.phone,
          agentIds: parsed.data.agentIds,
          ...(parsed.data.pin ? { pin: parsed.data.pin } : {}),
        }),
      );
    } catch (error) {
      if (error instanceof PhoneSettingsError) {
        return context.json({ error: error.message }, 400);
      }
      throw error;
    }
  });

  routes.post("/call/:approvalId", requireUser, async (context) => {
    const outcome = await phone.callAbout(
      context.var.actor.id,
      context.req.param("approvalId"),
    );
    if ("refused" in outcome) {
      return context.json({ error: REFUSALS[outcome.refused] }, 409);
    }
    return context.json({ call: callDto(outcome.call) }, 201);
  });

  routes.get("/calls", requireUser, async (context) =>
    context.json({
      calls: (await phone.active(context.var.actor.id)).map(callDto),
    }),
  );

  routes.post("/calls/:callId/answer", requireUser, async (context) => {
    const call = await phone.answer(
      context.var.actor.id,
      context.req.param("callId"),
    );
    return call
      ? context.json({ call: callDto(call) })
      : context.json({ error: "No such call." }, 404);
  });

  routes.post("/calls/:callId/keys", requireUser, async (context) => {
    const body = (await context.req.json().catch(() => null)) as {
      keys?: unknown;
    } | null;
    const keys = typeof body?.keys === "string" ? body.keys : "";
    if (!/^[0-9#*]{1,9}$/.test(keys)) {
      return context.json({ error: "Press digits, * or #." }, 400);
    }
    const call = await phone.press(
      context.var.actor.id,
      context.req.param("callId"),
      keys,
    );
    return call
      ? context.json({ call: callDto(call) })
      : context.json({ error: "No such call." }, 404);
  });

  routes.post("/calls/:callId/hang-up", requireUser, async (context) => {
    return (await phone.hangUp(
      context.var.actor.id,
      context.req.param("callId"),
    ))
      ? context.body(null, 204)
      : context.json({ error: "No such call." }, 404);
  });

  return routes;
}
