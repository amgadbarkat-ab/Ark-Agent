import type { AgentProfile } from "./queries";

export const PICKED_HARNESS_AGENT_ID = "picked-harness";

const GENERAL_ASSISTANT_ID = "general-assistant";

/**
 * Who a message with no `@` goes to when the server cannot say: the lead of the person's team, then
 * the General Assistant, then the only one there is. Otherwise nobody, and the person is asked.
 *
 * Never the one picked in setup: it may hold other tools than the person expects. The server decides
 * the same way; see `defaultRoutingProfile` there.
 */
export function untaggedRecipient(
  agents: readonly AgentProfile[] | undefined,
): AgentProfile | undefined {
  return (
    agents?.find((candidate) => candidate.primary && candidate.mine) ??
    agents?.find((candidate) => candidate.id === GENERAL_ASSISTANT_ID) ??
    (agents?.length === 1 ? agents[0] : undefined)
  );
}

/**
 * Who the digital employee's own page opens on when its address names nobody: the person's primary,
 * then the one picked in setup. The page shows who it is, so nothing is sent to a surprise.
 */
export function defaultAgentProfile(
  agents: readonly AgentProfile[] | undefined,
): AgentProfile | undefined {
  return (
    agents?.find((candidate) => candidate.primary && candidate.mine) ??
    agents?.find((candidate) => candidate.id === PICKED_HARNESS_AGENT_ID) ??
    agents?.[0]
  );
}

export function defaultAgentId(
  agents: readonly AgentProfile[] | undefined,
): string | undefined {
  return defaultAgentProfile(agents)?.id;
}
