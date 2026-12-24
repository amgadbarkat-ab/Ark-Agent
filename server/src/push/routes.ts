import { Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import type { AppVariables } from "../auth/guards";
import { isAllowedPushEndpoint } from "./endpoints";
import type { PushSender } from "./sender";
import type { PushStore } from "./store";

type Middleware = MiddlewareHandler<{ Variables: AppVariables }>;

/** How long between two test notifications to the same person, so a button cannot become a hose. */
const TEST_EVERY_MS = 10_000;

const keyField = z
  .string()
  .min(8)
  .max(512)
  // base64url, which is what a browser gives
  .regex(/^[A-Za-z0-9_-]+={0,2}$/);

const subscriptionBody = z.strictObject({
  endpoint: z.string().max(2048),
  keys: z.strictObject({ p256dh: keyField, auth: keyField }),
});

const removalBody = z.strictObject({ endpoint: z.string().max(2048) });
const detailsBody = z.strictObject({
  endpoint: z.string().max(2048),
  showDetails: z.boolean(),
});

/**
 * A person's own devices for notifications.
 *
 * Everything is the signed-in person's: they register their own browser, remove their own, and test
 * their own. The keys a browser gives are never returned.
 */
export function pushRoutes(options: {
  requireUser: Middleware;
  store: PushStore;
  sender: PushSender;
  /** The public half of the server's push key, which the browser needs to subscribe. */
  publicKey: string;
  extraHosts?: readonly string[];
  now?: () => number;
}) {
  const { requireUser, store, sender, publicKey } = options;
  const extraHosts = options.extraHosts ?? [];
  const now = options.now ?? Date.now;
  const lastTest = new Map<string, number>();
  const app = new Hono<{ Variables: AppVariables }>();
  app.use("*", requireUser);

  app.get("/", async (context) =>
    context.json({
      enabled: true,
      publicKey,
      devices: await store.count(context.var.actor.id),
    }),
  );

  app.put("/subscription", async (context) => {
    const parsed = subscriptionBody.safeParse(
      await context.req.json().catch(() => undefined),
    );
    if (!parsed.success) {
      return context.json(
        { error: "That is not a notification subscription." },
        400,
      );
    }
    if (!isAllowedPushEndpoint(parsed.data.endpoint, extraHosts)) {
      return context.json(
        {
          error: "That address is not one this server sends notifications to.",
        },
        400,
      );
    }
    await store.save(context.var.actor.id, {
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
    });
    return context.json({ ok: true });
  });

  /*
   * What this device shows about a request. The endpoint is a credential, so it is asked for in a
   * body and never in an address, where a log would keep it. Both answer the same for a device that
   * is somebody else's as for one nobody has.
   */
  app.post("/subscription/details", async (context) => {
    const parsed = removalBody.safeParse(
      await context.req.json().catch(() => undefined),
    );
    if (!parsed.success) {
      return context.json({ error: "Say which device." }, 400);
    }
    return context.json({
      showDetails: await store.showsDetails(
        context.var.actor.id,
        parsed.data.endpoint,
      ),
    });
  });

  app.patch("/subscription/details", async (context) => {
    const parsed = detailsBody.safeParse(
      await context.req.json().catch(() => undefined),
    );
    if (!parsed.success) {
      return context.json(
        { error: "Say which device, and whether it shows details." },
        400,
      );
    }
    const { endpoint, showDetails } = parsed.data;
    // Tied to this session, so it ends with it. A deployment whose sign-in keeps no session here
    // has nothing to tie it to, and a choice that never ended is what this is there to prevent.
    const sessionId = context.var.sessionId ?? null;
    if (showDetails && sessionId === null) {
      return context.json(
        { error: "Details cannot be shown with this way of signing in." },
        409,
      );
    }
    await store.setShowDetails(
      context.var.actor.id,
      endpoint,
      showDetails ? sessionId : null,
    );
    return context.json({
      showDetails: await store.showsDetails(context.var.actor.id, endpoint),
    });
  });

  app.delete("/subscription", async (context) => {
    const parsed = removalBody.safeParse(
      await context.req.json().catch(() => undefined),
    );
    if (!parsed.success) {
      return context.json(
        { error: "Say which device to stop notifying." },
        400,
      );
    }
    // The same answer whether it was theirs, someone else's or nobody's: a device is not something
    // to be found out about by asking.
    await store.remove(context.var.actor.id, parsed.data.endpoint);
    return context.json({ ok: true });
  });

  app.post("/test", async (context) => {
    const userId = context.var.actor.id;
    const last = lastTest.get(userId);
    if (last !== undefined && now() - last < TEST_EVERY_MS) {
      return context.json({ error: "Wait a few seconds and try again." }, 429);
    }
    lastTest.set(userId, now());
    const result = await sender.notify(userId, {
      title: "Notifications are on",
      body: "This is how Ark will tell you when your digital employees finish something.",
      url: "/",
      tag: "test",
    });
    return context.json(result);
  });

  return app;
}
