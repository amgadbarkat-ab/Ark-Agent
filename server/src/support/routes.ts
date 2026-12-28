/**
 * Help & support over HTTP (#149), at `/api/support`, for the signed-in person:
 * - GET  /           whether this install can send a request, whether it is verified (activated,
 *                    so BlackArk knows whose it is), and the person's requests
 * - POST /preview    exactly what would be sent, for the person to read first
 * - POST /requests   send it (kept and sent again later if BlackArk cannot be reached)
 * - GET  /replies    BlackArk's replies to the person's own requests (Gap 3); `available` false
 *                    when they cannot be fetched now
 * - GET  /news      what BlackArk answered, in a case or in the chat, that the person has not read
 * - POST /seen      they were shown the answers up to this time, in one case or in the chat
 * - GET  /chat/available  whether the live chat is this customer's (24/7 Priority Support)
 * - GET  /chat       the person's live chat with BlackArk (?language=el or en)
 * - POST /chat       sends one message in it: an id made by the app, and the words
 * - GET  /priority   24/7 Priority Support: the offer, this customer's plan and BlackArk's buy page
 *                    (`?fresh=1` asks BlackArk again, after paying)
 */
import { Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import type { AppVariables } from "../auth/guards";
import {
  SupportChatError,
  type SupportPayload,
  type SupportService,
  SupportUnavailableError,
} from "./service";

type Middleware = MiddlewareHandler<{ Variables: AppVariables }>;

/*
 * Any subject and any words in "What happened" (Amgad, 19 Dec 2026): a minimum of 3 and 10
 * characters left "See what will be sent" greyed out for a short request, with no reason given.
 */
const body = z.strictObject({
  subject: z.string().trim().min(1, "Write a subject.").max(200),
  message: z.string().trim().min(1, "Write what happened.").max(8000),
  urgent: z.boolean(),
  includeDiagnostics: z.boolean(),
  language: z.enum(["el", "en"]),
  // Before activation only; empty means none given.
  contactEmail: z
    .union([z.literal(""), z.string().trim().email().max(254)])
    .optional(),
});
const sendBody = body.extend({ previewId: z.string().uuid().optional() });

const chatLanguage = z.enum(["el", "en"]);
const chatBody = z.strictObject({
  id: z.uuid(),
  text: z.string().trim().min(1).max(4000),
  language: chatLanguage,
});

const seenBody = z.strictObject({
  case: z.union([z.literal("chat"), z.int().positive()]),
  at: z.iso.datetime({ offset: true }),
});

/** Says what is wrong in the request, in one of a few fixed sentences; never echoes what was sent. */
function refusal(error: z.ZodError): string {
  const field = (issue: z.core.$ZodIssue) => issue.path[0];
  const tooShort = new Set(
    error.issues.filter((issue) => issue.code === "too_small").map(field),
  );
  if (tooShort.has("subject") && tooShort.has("message")) {
    return "Write a subject and what happened.";
  }
  if (tooShort.has("subject")) return "Write a subject.";
  if (tooShort.has("message")) return "Write what happened.";
  const fields = new Set(error.issues.map(field));
  if (fields.has("contactEmail")) {
    return "Check the email address, or leave it empty.";
  }
  if (error.issues.some((issue) => issue.code === "too_big")) {
    return "The subject is at most 200 characters and what happened at most 8,000.";
  }
  return "The request could not be read. Write it again.";
}

export function supportRoutes(
  requireUser: Middleware,
  service: SupportService,
  /** A staff sub-profile sees the plan but never the buy page (Amgad, 24 Nov 2026). */
  isSubprofile?: (userId: string) => Promise<boolean>,
) {
  const app = new Hono<{ Variables: AppVariables }>();
  app.use("*", requireUser);

  /**
   * The install's proof speaks for the whole business at BlackArk, so only the administrator reads it. A
   * staff sub-profile is told that it goes, with everything else they send in full.
   */
  const asSeenBy = async (userId: string) => {
    const sub = (await isSubprofile?.(userId)) === true;
    return (payload: SupportPayload): SupportPayload => {
      if (!sub || payload.proof === null) return payload;
      const hidden = { signature: "" };
      return {
        ...payload,
        proof:
          payload.proof.kind === "profile"
            ? { kind: "profile", profile: "", ...hidden }
            : { kind: "code", payload: "", ...hidden },
      };
    };
  };

  app.get("/", async (context) => {
    const seen = await asSeenBy(context.var.actor.id);
    return context.json({
      available: await service.available(),
      verified: await service.verified(),
      requests: (await service.list(context.var.actor.id)).map((one) => ({
        ...one,
        payload: seen(one.payload),
      })),
    });
  });

  app.get("/replies", async (context) => {
    const cases = await service.replies(context.var.actor.id);
    return context.json({ available: cases !== null, cases: cases ?? [] });
  });

  app.get("/news", async (context) =>
    context.json({ news: await service.news(context.var.actor.id) }),
  );

  app.post("/seen", async (context) => {
    const parsed = seenBody.safeParse(
      await context.req.json().catch(() => null),
    );
    if (!parsed.success)
      return context.json({ error: "That could not be marked as read." }, 400);
    await service.markSeen(context.var.actor.id, parsed.data);
    return context.json({ ok: true });
  });

  const chatFailure = (error: unknown) => {
    if (error instanceof SupportChatError)
      return { status: error.status, message: error.message };
    if (error instanceof SupportUnavailableError)
      return { status: 409 as const, message: error.message };
    throw error;
  };

  app.get("/chat/available", async (context) =>
    context.json({
      available: await service.chatAvailable(context.var.actor.id),
    }),
  );

  app.get("/chat", async (context) => {
    const language = chatLanguage.safeParse(context.req.query("language"));
    try {
      return context.json({
        chat: await service.chat(
          context.var.actor.id,
          language.success ? language.data : "en",
        ),
      });
    } catch (error) {
      const { status, message } = chatFailure(error);
      return context.json({ error: message }, status);
    }
  });

  app.post("/chat", async (context) => {
    const parsed = chatBody.safeParse(
      await context.req.json().catch(() => null),
    );
    if (!parsed.success)
      return context.json(
        { error: "Write a message of at most 4,000 characters." },
        400,
      );
    const { id, text, language } = parsed.data;
    try {
      return context.json({
        chat: await service.chat(context.var.actor.id, language, { id, text }),
      });
    } catch (error) {
      const { status, message } = chatFailure(error);
      return context.json({ error: message }, status);
    }
  });

  app.get("/priority", async (context) => {
    // Only the administrator asks BlackArk again (F9): a sub-profile cannot use up the install's
    // hourly allowance at blackark.uk.
    const sub = (await isSubprofile?.(context.var.actor.id)) === true;
    const view = await service.priority(
      !sub && context.req.query("fresh") === "1",
    );
    return context.json(sub ? { ...view, buyUrl: null } : view);
  });

  const read = async (raw: unknown) => body.safeParse(raw);
  /** The signed-in person's own address, from the session; never taken from the request body. */
  const actorEmail = (context: { var: { actor: unknown } }) => {
    const email = (context.var.actor as { email?: unknown }).email;
    return typeof email === "string" ? email : null;
  };

  app.post("/preview", async (context) => {
    const parsed = await read(await context.req.json().catch(() => null));
    if (!parsed.success)
      return context.json({ error: refusal(parsed.error) }, 400);
    try {
      const payload = await service.preview(context.var.actor.id, {
        ...parsed.data,
        replyEmail: actorEmail(context),
      });
      const seen = await asSeenBy(context.var.actor.id);
      return context.json({ payload: seen(payload) });
    } catch (error) {
      if (error instanceof SupportUnavailableError)
        return context.json({ error: error.message }, 409);
      throw error;
    }
  });

  app.post("/requests", async (context) => {
    const parsed = sendBody.safeParse(
      await context.req.json().catch(() => null),
    );
    if (!parsed.success)
      return context.json({ error: refusal(parsed.error) }, 400);
    const { previewId: _previewId, ...input } = parsed.data;
    try {
      const request = await service.submit(
        context.var.actor.id,
        { ...input, replyEmail: actorEmail(context) },
        parsed.data.previewId,
      );
      const seen = await asSeenBy(context.var.actor.id);
      return context.json(
        { request: { ...request, payload: seen(request.payload) } },
        201,
      );
    } catch (error) {
      if (error instanceof SupportUnavailableError)
        return context.json({ error: error.message }, 409);
      throw error;
    }
  });

  return app;
}
