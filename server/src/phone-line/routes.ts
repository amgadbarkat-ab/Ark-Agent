/**
 * The business's phone lines (#109), for administrators: set them up, switch them off, remove them,
 * and read the call log. Mounted at `/api/phone-line`. `/` is the first number, as before several
 * numbers; `/lines` and `/lines/:id` are every number (Amgad, 4 Dec 2026: a call centre).
 *
 * The line token and the speech key go in once, in masked fields, and are never sent back.
 */
import type { Context, MiddlewareHandler } from "hono";
import { Hono } from "hono";
import { z } from "zod";
import { type AppVariables, requireAdmin } from "../auth/guards";
import { PhoneNumberNotReadyError, type PhoneNumberService } from "./numbers";
import {
  CENTRE_INFO_MAX,
  isLineId,
  MAX_ANSWERING,
  PhoneLineRefusedError,
  type PhoneLineService,
} from "./service";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const day = z
  .strictObject({ from: time, to: time })
  .refine((d) => d.from < d.to);

const CENTRE_INFO_TOO_LONG =
  "The centre information is at most 4,000 characters.";
const AFTER_HOURS_TOO_LONG =
  "The after-hours greeting is at most 300 characters.";
const HIDDEN_CHARACTERS =
  "Remove the hidden characters from the centre information or the after-hours greeting.";
/**
 * Text a person typed: no control characters but new lines and tabs, and no invisible direction or
 * zero-width marks that could hide words from the administrator reading it back.
 */
function plainText(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    const control =
      (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
      code === 0x7f;
    const invisible =
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0xfeff;
    if (control || invisible) return false;
  }
  return true;
}

const body = z.strictObject({
  relayUrl: z.string().trim().url().max(300),
  lineToken: z.string().trim().min(20).max(200).optional(),
  speechKey: z.string().trim().min(10).max(400).optional(),
  name: z.string().trim().max(60).optional(),
  agentId: z.string().min(1).max(200),
  agentIds: z.array(z.string().min(1).max(200)).max(MAX_ANSWERING).optional(),
  speechModel: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{1,80}$/),
  voice: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{1,40}$/),
  greeting: z.string().trim().min(1).max(300),
  afterHoursGreeting: z
    .string()
    .trim()
    .max(300, AFTER_HOURS_TOO_LONG)
    .refine(plainText, HIDDEN_CHARACTERS)
    .nullable()
    .optional(),
  centreInfo: z
    .string()
    .trim()
    .max(CENTRE_INFO_MAX, CENTRE_INFO_TOO_LONG)
    .refine(plainText, HIDDEN_CHARACTERS)
    .nullable()
    .optional(),
  hours: z
    .strictObject({
      "0": day.optional(),
      "1": day.optional(),
      "2": day.optional(),
      "3": day.optional(),
      "4": day.optional(),
      "5": day.optional(),
      "6": day.optional(),
    })
    .nullable(),
  enabled: z.boolean(),
});

export function createPhoneLineRoutes(options: {
  phoneLine: PhoneLineService & { numbers?: PhoneNumberService };
  requireUser: MiddlewareHandler<{ Variables: AppVariables }>;
}) {
  const { phoneLine, requireUser } = options;
  const routes = new Hono<{ Variables: AppVariables }>();

  routes.get("/", requireUser, async (context) => {
    const denied = requireAdmin(context);
    if (denied) return denied;
    const allowed = await phoneLine.allowed();
    return context.json({
      allowed,
      line: allowed ? await phoneLine.settings() : null,
      lines: allowed ? await phoneLine.lines() : [],
      features: allowed
        ? await phoneLine.features()
        : { outgoingCalls: false, approvalCalls: false },
    });
  });

  /** "Allow outgoing calls" (v0.1.72): each call is still approved by the person who asked for it. */
  routes.put("/features", requireUser, async (context) => {
    const denied = requireAdmin(context);
    if (denied) return denied;
    const parsed = z
      .strictObject({ outgoingCalls: z.boolean() })
      .safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) return context.json({ error: "Say on or off." }, 400);
    try {
      return context.json({
        features: await phoneLine.setFeatures(
          context.var.actor.id,
          parsed.data,
        ),
      });
    } catch (error) {
      if (error instanceof PhoneLineRefusedError) {
        return context.json({ error: error.message }, 400);
      }
      throw error;
    }
  });

  const INVALID =
    "Check the relay address, the employee, the voice, the greeting and the hours.";

  /** The two free-text fields say what is wrong with them; anything else gets the general line. */
  const invalid = (error: z.ZodError) => {
    const own = error.issues.find(
      (issue) =>
        (issue.path[0] === "centreInfo" ||
          issue.path[0] === "afterHoursGreeting") &&
        issue.code !== "invalid_type",
    );
    return own ? own.message : INVALID;
  };

  /** Saves one line from the request, or answers why not. */
  async function saveFrom(
    context: Context<{ Variables: AppVariables }>,
    write: (
      input: z.infer<typeof body>,
    ) => ReturnType<PhoneLineService["save"]>,
  ) {
    const parsed = body.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success)
      return context.json({ error: invalid(parsed.error) }, 400);
    try {
      return context.json({ line: await write(parsed.data) });
    } catch (error) {
      if (error instanceof PhoneLineRefusedError) {
        return context.json({ error: error.message }, 400);
      }
      throw error;
    }
  }

  routes.put("/", requireUser, async (context) => {
    const denied = requireAdmin(context);
    if (denied) return denied;
    return saveFrom(context, (input) =>
      phoneLine.save(context.var.actor.id, input),
    );
  });

  routes.get("/lines", requireUser, async (context) => {
    const denied = requireAdmin(context);
    if (denied) return denied;
    const allowed = await phoneLine.allowed();
    return context.json({
      allowed,
      lines: allowed ? await phoneLine.lines() : [],
    });
  });

  /** A further number the business ordered, with the token BlackArk gave for it. */
  routes.post("/lines", requireUser, async (context) => {
    const denied = requireAdmin(context);
    if (denied) return denied;
    return saveFrom(context, (input) =>
      phoneLine.add(context.var.actor.id, input),
    );
  });

  routes.put("/lines/:id", requireUser, async (context) => {
    const denied = requireAdmin(context);
    if (denied) return denied;
    const id = context.req.param("id");
    if (!isLineId(id)) return context.json({ error: "No such line." }, 404);
    if (!(await phoneLine.lines()).some((line) => line.id === id))
      return context.json({ error: "No such line." }, 404);
    return saveFrom(context, (input) =>
      phoneLine.save(context.var.actor.id, input, id),
    );
  });

  routes.delete("/lines/:id", requireUser, async (context) => {
    const denied = requireAdmin(context);
    if (denied) return denied;
    const id = context.req.param("id");
    if (!isLineId(id)) return context.json({ error: "No such line." }, 404);
    await phoneLine.remove(context.var.actor.id, id);
    return context.body(null, 204);
  });

  routes.delete("/", requireUser, async (context) => {
    const denied = requireAdmin(context);
    if (denied) return denied;
    await phoneLine.remove(context.var.actor.id);
    return context.body(null, 204);
  });

  /**
   * More numbers bought in the app (Amgad, 4 Dec 2026): the price, the buy link and each order, with
   * no token; and a ready number made a line here, with the token only this server ever holds.
   */
  routes.get("/numbers", requireUser, async (context) => {
    const denied = requireAdmin(context);
    if (denied) return denied;
    if (!phoneLine.numbers || !(await phoneLine.allowed()))
      return context.json({
        available: false,
        monthlyCents: null,
        buyUrl: null,
        numbers: [],
        error: null,
      });
    return context.json(await phoneLine.numbers.view());
  });

  routes.post("/numbers/:id/set-up", requireUser, async (context) => {
    const denied = requireAdmin(context);
    if (denied) return denied;
    const id = context.req.param("id");
    const numbers = phoneLine.numbers;
    if (!numbers || !/^[0-9a-f]{16}$/.test(id))
      return context.json({ error: "No such number." }, 404);
    const parsed = body
      .omit({ lineToken: true })
      .safeParse(await context.req.json().catch(() => null));
    if (!parsed.success)
      return context.json({ error: invalid(parsed.error) }, 400);
    try {
      return context.json({
        line: await numbers.setUp(context.var.actor.id, id, parsed.data),
      });
    } catch (error) {
      if (
        error instanceof PhoneLineRefusedError ||
        error instanceof PhoneNumberNotReadyError
      ) {
        return context.json({ error: error.message }, 400);
      }
      throw error;
    }
  });

  routes.get("/calls", requireUser, async (context) => {
    const denied = requireAdmin(context);
    if (denied) return denied;
    if (!(await phoneLine.allowed())) return context.json({ calls: [] });
    return context.json({ calls: await phoneLine.calls(50) });
  });

  routes.post("/calls/:id/callback-done", requireUser, async (context) => {
    const denied = requireAdmin(context);
    if (denied) return denied;
    const id = context.req.param("id");
    if (!/^[0-9a-f-]{36}$/.test(id))
      return context.json({ error: "No such call." }, 404);
    return (await phoneLine.markCallbackDone(id))
      ? context.body(null, 204)
      : context.json(
          { error: "No such callback, or it is already done." },
          404,
        );
  });

  return routes;
}
