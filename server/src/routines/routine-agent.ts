import type { AbstractAgent } from "@ag-ui/client";
import type { AgentActor } from "../agents/profile-types";
import type { createRunLimits } from "../agents/run-limits";
import { RunLimitsAgent } from "../agents/run-limits";
import { StoppableAgent, type StoppedRuns } from "../agents/stopped-runs";
import type { AuditInitiator } from "../audit";
import {
  type ModelForActor,
  type RuntimeModel,
  withPersonalModels,
} from "../copilot";

/**
 * What stands around an employee on a routine's turn.
 *
 * A routine's turn does not go through the plan's gate, where every other run gets these, so it gets
 * them here: Stop, and the note of what is left. Its time limit is the reason the note matters most
 * here. A turn past it is cut off, and an employee nobody told loses the work.
 */
export function routineAgent(
  agent: AbstractAgent,
  who: { actor: { id: string; role: string }; botId: string },
  deps: {
    limits: ReturnType<typeof createRunLimits>;
    stoppedRuns: Pick<StoppedRuns, "stop">;
  },
): AbstractAgent {
  return new StoppableAgent(
    new RunLimitsAgent(agent, (runId) =>
      deps.limits(
        {
          actorId: who.actor.id,
          botId: who.botId,
          seesBalance: who.actor.role === "admin",
          takesPlace: false,
        },
        runId,
      ),
    ),
    deps.stoppedRuns,
  );
}

/**
 * One employee, built for a routine's turn as its owner, with the AI the owner chose for it.
 *
 * Every other run is built where a request or a hand-off arrives; a routine has neither, so what those
 * two do about whose AI answers has to be done here as well.
 */
export function createRoutineAgentBuilder(deps: {
  actorFor: (ownerUserId: string) => Promise<AgentActor>;
  /** The deployment's own AI, for an owner who chose none. */
  model: RuntimeModel;
  modelForActor: ModelForActor;
  /** Builds the one employee, with the AI it is handed. */
  build: (input: {
    actor: AgentActor;
    model: RuntimeModel;
    agentId: string;
    initiator: AuditInitiator;
  }) => Promise<Record<string, AbstractAgent>>;
  limits: ReturnType<typeof createRunLimits>;
  stoppedRuns: Pick<StoppedRuns, "stop">;
}) {
  return async ({
    ownerUserId,
    agentId,
    initiator,
  }: {
    ownerUserId: string;
    agentId: string;
    initiator: AuditInitiator;
  }): Promise<AbstractAgent> => {
    const actor = await deps.actorFor(ownerUserId);
    const agents = await deps.build({
      actor,
      // As in a chat: one that cannot be opened is the reason the routine gives, where it needs it.
      model: withPersonalModels(deps.model, await deps.modelForActor(actor.id)),
      agentId,
      initiator,
    });
    const agent = agents[agentId];
    if (!agent) {
      /*
       * Named, and raised rather than swallowed. The routine's Bot was deleted, or made private by
       * somebody else, or the owner lost the role that could see it. The runner turns this into a
       * failed run row with this sentence on it, the first failure is said once in the channel, and
       * the fatigue rule switches the routine off after ten — which is exactly the right handling for
       * a routine pointed at something that is not coming back.
       */
      const error = new Error(
        `That digital employee is no longer registered, so this routine has nothing to run: ${agentId}.`,
      );
      error.name = "RoutineBotNotRegistered";
      throw error;
    }
    return routineAgent(agent, { actor, botId: agentId }, deps);
  };
}
