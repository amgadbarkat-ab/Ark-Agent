/**
 * "Train your agents" over HTTP, at `/api/training`, for administrators (a staff sub-profile cannot
 * buy for the business):
 * - GET    /?fresh=1            whether BlackArk offers it, its prices, and this person's requests
 * - POST   /requests            makes the package here and shows it; nothing leaves the computer
 * - GET    /requests/:id/text   the whole package, exactly as it would be sent
 * - POST   /requests/:id/order  {agree: true}: BlackArk's payment page for it
 * - POST   /requests/:id/cancel ends the subscription at the end of the paid month
 * - DELETE /requests/:id        deletes one BlackArk does not have
 */
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import {
  MAX_TRAINING_AGENTS,
  MAX_TRAINING_CONTEXT,
  MAX_TRAINING_GOAL,
  MAX_TRAINING_MONTHS,
} from "../../../shared/training";
import { type AppVariables, requireAdmin } from "../auth/guards";
import { TrainingAgentError } from "./package";
import { TrainingError, type TrainingService } from "./service";

type Env = { Variables: AppVariables };

const input = z.strictObject({
  agentIds: z.array(z.string().min(1).max(200)).min(1).max(MAX_TRAINING_AGENTS),
  goal: z.string().trim().min(1).max(MAX_TRAINING_GOAL),
  context: z.string().trim().max(MAX_TRAINING_CONTEXT),
  months: z.number().int().min(1).max(MAX_TRAINING_MONTHS),
  includeChats: z.boolean(),
});

export function trainingRoutes(
  requireUser: MiddlewareHandler<Env>,
  service: TrainingService,
  isSubprofile?: (userId: string) => Promise<boolean>,
) {
  const app = new Hono<Env>();
  app.use("*", requireUser);
  app.use("*", async (context, next) => {
    const denied = requireAdmin(context);
    if (denied) return denied;
    if (await isSubprofile?.(context.var.actor.id))
      return context.json(
        { error: "Only the administrator can order training." },
        403,
      );
    return next();
  });

  const actor = (context: Context<Env>) => ({
    id: context.var.actor.id,
    role: context.var.actor.role,
  });
  app.onError((error, context) => {
    if (error instanceof TrainingError)
      return context.json({ error: error.message }, error.status);
    if (error instanceof TrainingAgentError)
      return context.json({ error: error.message }, 409);
    throw error;
  });
  const id = z.uuid();
  app.use("/requests/:id/*", async (context, next) =>
    id.safeParse(context.req.param("id")).success
      ? next()
      : context.json({ error: "There is no such request." }, 404),
  );

  app.get("/", async (context) =>
    context.json({
      training: await service.view(
        actor(context),
        context.req.query("fresh") === "1",
      ),
    }),
  );

  app.post("/requests", async (context) => {
    const parsed = input.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success)
      return context.json(
        {
          error: `Choose 1 to ${MAX_TRAINING_AGENTS} digital employees, write the goal, and set 1 to ${MAX_TRAINING_MONTHS} months.`,
        },
        400,
      );
    return context.json(
      { prepared: await service.prepare(actor(context), parsed.data) },
      201,
    );
  });

  app.get("/requests/:id/text", async (context) => {
    const body = await service.read(actor(context), context.req.param("id"));
    return context.body(body, 200, {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": 'attachment; filename="arkagent-training.json"',
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
  });

  app.post("/requests/:id/order", async (context) => {
    const parsed = z
      .strictObject({ agree: z.literal(true) })
      .safeParse(await context.req.json().catch(() => null));
    if (!parsed.success)
      return context.json(
        { error: "Agree to it being sent to BlackArk first." },
        400,
      );
    return context.json({
      order: await service.order(actor(context), context.req.param("id")),
    });
  });

  app.post("/requests/:id/cancel", async (context) => {
    await service.cancel(actor(context), context.req.param("id"));
    return context.json({ cancelled: true });
  });

  app.delete("/requests/:id", async (context) => {
    const wanted = context.req.param("id");
    if (!id.safeParse(wanted).success)
      return context.json({ error: "There is no such request." }, 404);
    await service.discard(actor(context), wanted);
    return context.body(null, 204);
  });

  return app;
}
