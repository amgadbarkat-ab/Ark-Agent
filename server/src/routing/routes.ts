import type { MiddlewareHandler } from "hono";
import { Hono } from "hono";
import type { AgentProfileStore } from "../agents/profile-store";
import type { AgentProfile } from "../agents/profile-types";
import type { AuditStore } from "../audit";
import { recordAuditEvent } from "../audit";
import type { AppVariables } from "../auth/guards";
import type {
  IntentRouter,
  RoutingCandidate,
  RoutingUndecided,
} from "./classify";

/** The deployment's everyday digital employee, who takes what nobody else is clearly for. */
const GENERAL_ASSISTANT_ID = "general-assistant";

/** Said when a message names nobody and nobody may be assumed. */
export const CHOOSE_WHO =
  "It isn't clear who this message is for. Type @ and choose a digital employee, then send it again.";

/**
 * The person's own primary digital employee, the lead of their team, or undefined.
 *
 * Theirs only: an administrator sees other people's coworkers on the roster, and somebody else's lead
 * is not where this person's untagged message belongs.
 */
export function leadOf(
  roster: readonly AgentProfile[],
  actorId: string | undefined,
): AgentProfile | undefined {
  return actorId
    ? roster.find((agent) => agent.primary && agent.ownerUserId === actorId)
    : undefined;
}

/**
 * Who an untagged message goes to when the router cannot say: the person's lead, then the General
 * Assistant, then the only one there is. Otherwise nobody, and the person is asked to choose.
 *
 * Never the one picked in setup, or whoever is first: each may hold other tools than the person
 * expects of an everyday question, and a router that is down for a minute is no reason to use them.
 */
export function defaultRoutingProfile(
  roster: readonly AgentProfile[],
  actorId?: string,
): AgentProfile | undefined {
  return (
    leadOf(roster, actorId) ??
    roster.find((agent) => agent.id === GENERAL_ASSISTANT_ID) ??
    (roster.length === 1 ? roster[0] : undefined)
  );
}

const DEV_ACTOR_EMAIL = "dev@openbot.local";

/**
 * Who to record the routing against, or nobody.
 *
 * The single-user development actor is not a real person and has no row to point at, so it is left
 * off rather than written as a user id that resolves to nothing.
 */
function actorId(
  actor:
    | {
        id?: string;
        email?: string;
      }
    | null
    | undefined,
): string | undefined {
  return actor?.id && actor.email !== DEV_ACTOR_EMAIL ? actor.id : undefined;
}

/**
 * Decide which coworker a message is for, before a channel is pinned to one.
 *
 * The roster is read for the person asking, so this can only ever land on a coworker they are
 * already allowed to reach. The decision is recorded like every other one in the product: a
 * `channel.routed` row names where it went and why, and carries the candidate ids but never the
 * message itself, which the audit payload redaction would drop anyway.
 *
 * A person who named a coworker with `@` has already decided, so nothing is inferred and no model
 * is called. It is still recorded, with `viaMention` true and the person as the reason. Without
 * that the trail answered "why did this go to Risk Analyst" for routed conversations and said
 * nothing at all for chosen ones, which reads exactly like a row that failed to write.
 */
export function createRoutingRoutes(
  store: AgentProfileStore,
  router: IntentRouter,
  requireUser: MiddlewareHandler<{ Variables: AppVariables }>,
  auditStore?: AuditStore,
  /**
   * Which systems a coworker can reach, for the router to weigh alongside what it is for.
   *
   * Optional, and absent leaves routing exactly as it was: a deployment with no connectors has
   * nothing to add here, and one that cannot answer the question should not have routing fail over
   * it. Asked per request rather than held, because a grant added a minute ago has to count.
   */
  reachableSystems?: (agentId: string) => Promise<readonly string[]>,
) {
  const routes = new Hono<{ Variables: AppVariables }>();

  /*
   * The one place a `channel.routed` row is written, for both ways a message finds a coworker.
   *
   * Two call sites writing the same event is two payloads that drift, and a trail whose rows mean
   * slightly different things depending on which branch produced them cannot be read at all.
   */
  async function record(
    actorUserId: string | undefined,
    chosen: string,
    reason: string,
    fallback: boolean,
    viaMention: boolean,
    candidates: readonly string[],
    /*
     * Why the router did not decide, when it did not.
     *
     * On the row rather than only in the sentence, because this is the field a deployment counts. A
     * router that has been unreachable for a week produced rows that read like ordinary
     * "no confident match" ones, which is how #178 went unnoticed for as long as it did.
     */
    undecided: RoutingUndecided | null,
  ): Promise<void> {
    if (!auditStore) return;
    await recordAuditEvent(auditStore, {
      eventType: "channel.routed",
      targetType: "agent",
      targetId: chosen,
      ...(actorUserId ? { actorUserId } : {}),
      payload: { chosen, reason, fallback, viaMention, candidates, undecided },
    });
  }

  routes.post("/", requireUser, async (context) => {
    const body = (await context.req.json().catch(() => null)) as {
      text?: unknown;
      agentId?: unknown;
    } | null;
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (!text) return context.json({ error: "A message is required." }, 400);
    // Unbounded text becomes the model prompt. Cap it so a multi-megabyte body cannot be used
    // to force a timeout or OOM in the router.
    if (text.length > 10000) {
      return context.json(
        { error: "A message of at most 10000 characters is required." },
        400,
      );
    }
    const named =
      typeof body?.agentId === "string" && body.agentId.trim()
        ? body.agentId.trim()
        : null;

    const actor = context.var.actor;
    const roster = await store.list(actor, false);
    if (roster.length === 0) {
      return context.json({ error: "No digital employee is available." }, 409);
    }

    /*
     * A named coworker is an instruction, not a question, so it is honoured as given.
     *
     * Checked against the same roster the router picks from, so `@` cannot reach further than
     * routing can: a name that is not on it is refused rather than quietly turned into somebody
     * else, because silently redirecting a message the person addressed by hand is the worst
     * available answer.
     */
    if (named) {
      const chosen = roster.find((a) => a.id === named);
      if (!chosen) {
        return context.json(
          { error: "That digital employee is not on your roster." },
          404,
        );
      }
      /*
       * Third person, because the audit page is not read by the person who chose.
       *
       * This said "you chose them yourself", which is true in the conversation and false on an
       * administrator's screen, where every row is somebody else's. The person is already on the
       * row as `actorUserId`; the reason only has to say what kind of decision it was.
       *
       * @zopeVaibhav had this right in #134.
       */
      const reason = "named by the person asking";
      // The person chose. Nothing was left to the router, so nothing about it was undecided.
      await record(
        actorId(actor),
        chosen.id,
        reason,
        false,
        true,
        [chosen.id],
        null,
      );
      return context.json({
        agentId: chosen.id,
        name: chosen.name,
        reason,
        fallback: false,
        viaMention: true,
      });
    }
    /*
     * A person with a team talks to its lead, and the lead hands the work to whoever it is for.
     *
     * The router used to choose among everybody on the roster, the deployment's own Bots included, and
     * fell back to one of those when it was unsure, which "hi" and "who are you?" always are. So the
     * owner who had hired Chief of Operations as primary and Customer Support was answered by the
     * deployment's general Bot, which knew nothing of the team and said it had no way to reach it
     * (v0.1.16). The lead holds `team_ask` and knows its colleagues; choosing for it is its job.
     */
    const lead = leadOf(roster, actor?.id);
    if (lead) {
      const reason =
        "the person's primary digital employee, who leads their team";
      await record(
        actorId(actor),
        lead.id,
        reason,
        false,
        false,
        [lead.id],
        null,
      );
      return context.json({
        agentId: lead.id,
        name: lead.name,
        reason,
        fallback: false,
        undecided: null,
        viaMention: false,
      });
    }

    const candidates: RoutingCandidate[] = await Promise.all(
      roster.map(async (a) => ({
        id: a.id,
        name: a.name,
        roleDescription: a.roleDescription,
        /*
         * Never allowed to break routing. A connector store that is slow or unhappy must not turn
         * "who is this for" into an error, so a failure here is the same as holding nothing: the
         * router falls back to matching on purpose alone, which is what it did before.
         */
        ...(reachableSystems
          ? {
              reaches: await reachableSystems(a.id).catch(
                () => [] as readonly string[],
              ),
            }
          : {}),
      })),
    );

    const decision = await router.route(
      text,
      candidates,
      // The same default the home screen uses.
      defaultRoutingProfile(roster, actor?.id)?.id ?? null,
      actor?.id,
    );
    if (!decision) {
      return context.json({ error: CHOOSE_WHO }, 409);
    }

    await record(
      actorId(actor),
      decision.agentId,
      decision.reason,
      decision.fallback,
      false,
      candidates.map((c) => c.id),
      decision.undecided,
    );

    return context.json({
      agentId: decision.agentId,
      name: decision.name,
      reason: decision.reason,
      fallback: decision.fallback,
      undecided: decision.undecided,
      viaMention: false,
    });
  });

  return routes;
}
