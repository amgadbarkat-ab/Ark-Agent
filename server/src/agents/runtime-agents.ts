import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { MODEL_HEADER } from "../../../shared/model-header";
import { visibleAgentProfiles } from "../accounts/visibility";
import { summaryGuidance } from "../chat-summary/service";
import type { ManagedAgentConfig } from "../config";
import { type RegisteredAgent, registeredAgentFromRow } from "../copilot";
import type { CredentialSecretReader } from "../credentials";
import type { Database } from "../db/client";
import {
  agentProfiles,
  agents,
  channelAgents,
  channelMemberships,
  channels,
} from "../db/schema";
import { type MemoryStore, memoryGuidance } from "../memories/store";
import { UnusableConnectionError } from "../models/for-actor";
import { agentAuthHeaders, authFromConfiguration } from "./auth-header";
import { RELAY_DOWN_MESSAGE } from "./container-relay";
import type { AgentActor } from "./profile-types";
import { type TeamMember, teamGuidance } from "./team";

/**
 * Read the agents one person may run, on every request.
 *
 * The filtering is in the query, not in JavaScript afterwards: a private coworker must never be
 * read into the process for an actor who cannot see it, and "we fetched it but did not show it" is
 * the shape most accidental disclosures take.
 */
export function createRuntimeAgentLoader(
  database: Database,
  /** Resolves a customer agent's key at load time. Absent means no agent can carry one. */
  vault?: { reader: CredentialSecretReader; encryptionKey: string },
  /** Secret for the deployment-managed Bot. Never sent to customer-owned endpoints. */
  managedAgent?: ManagedAgentConfig,
  /**
   * The model this person chose for themselves, as the header the deployment's own bot reads. Only
   * ever attached to an endpoint the deployment runs, beside the token that proves who is asking.
   * Absent, or answering undefined, leaves the bot on the model it was started with.
   */
  modelHeaderForActor?: (
    actorId: string,
    botId?: string,
  ) => Promise<string | undefined>,
  /**
   * What each of the person's digital employees keeps in mind, read once per load for all of them.
   * Absent leaves every employee with no memories section, which is what they had before.
   */
  memories?: Pick<MemoryStore, "forRun">,
  /**
   * Whether the containers can reach this server right now (#109): false on a desktop install
   * whose app was closed. Then each employee this deployment runs in a container says to open
   * ArkAgent instead of failing with "Connection error". Absent: always reachable.
   */
  containersReachServer?: () => Promise<boolean>,
  /**
   * Each employee's weekly summary of its conversations with this person (chat-summary/service.ts),
   * read once per load for all of them: the employee starts every request from it. Absent: none.
   */
  summaries?: {
    forRun(userId: string, agentIds: string[]): Promise<Map<string, string>>;
  },
  /** The model header with a grant naming one run, so a stopped run is refused a model as well. */
  modelHeaderForRun?: (header: string, runId: string) => string,
) {
  return async (actor: AgentActor): Promise<RegisteredAgent[]> => {
    const [active, tombstones] = await Promise.all([
      selectActiveAgents(database, actor),
      selectTombstoneAgents(database, actor),
    ]);

    // A row whose configuration cannot be understood is skipped rather than mounted as a broken
    // agent. Tombstones are appended after, and never overwrite a live agent of the same id.
    const registered = new Map<string, RegisteredAgent>();
    // The person's own digital employees, which is who each of them works with. Read from the rows
    // already loaded, so a team costs no query; another person's employee shared with them is a
    // colleague of that person's, not of theirs.
    const team: TeamMember[] = active
      .filter((row) => row.ownerUserId === actor.id)
      .map((row) => ({
        id: row.id,
        name: row.name,
        title: row.title,
        primary: row.isPrimary,
      }));
    const held = await memories?.forRun(
      actor.id,
      team.map((member) => member.id),
    );
    const summarised = await summaries
      ?.forRun(
        actor.id,
        team.map((member) => member.id),
      )
      .catch(() => new Map<string, string>());
    for (const row of active) {
      const agent = registeredAgentFromRow({
        ...row,
        team: row.ownerUserId === actor.id ? teamGuidance(row, team) : null,
        memory:
          row.ownerUserId === actor.id && (held || summarised?.has(row.id))
            ? [
                held ? memoryGuidance(held.get(row.id) ?? []) : null,
                summarised?.has(row.id)
                  ? summaryGuidance(summarised.get(row.id) as string)
                  : null,
              ]
                .filter((part): part is string => part !== null)
                .join("\n\n")
            : null,
      });
      if (!agent) continue;
      const isRemoteAgent =
        agent.type === "remote_ag_ui" || agent.type === "remote_mastra";
      // The key is resolved per load, rather than being cached on the row: revoking a
      // credential then takes effect on the next run rather than on the next restart.
      if (isRemoteAgent && vault) {
        const headers = await agentAuthHeaders({
          reader: vault.reader,
          encryptionKey: vault.encryptionKey,
          auth: authFromConfiguration(row.configuration),
        });
        if (headers) agent.headers = headers;
      }
      /*
       * Every endpoint this deployment runs gets the token, not just the first one.
       *
       * Matching a single endpoint left the harness picked during setup without it: registered,
       * addressable, routed to, and answering `401 unauthorised` to everything. Its container is
       * this deployment's own, started on a port this deployment chose with this token in its
       * environment, so it is the same relationship the Bot in the box has.
       */
      if (isRemoteAgent && managedAgent) {
        // Config parses URLs, while package rows retain their original spelling. Compare both
        // in canonical form so scheme/host case cannot silently drop the deployment token.
        const endpoint = managedEndpointIdentity(agent.endpoint);
        const ours =
          endpoint !== undefined &&
          [managedAgent.endpoint, managedAgent.alsoRun]
            .filter((url): url is URL => url !== undefined)
            .some((url) => endpoint === managedEndpointIdentity(url));
        if (ours && containersReachServer && !(await containersReachServer())) {
          registered.set(agent.id, {
            id: agent.id,
            name: agent.name,
            type: "unavailable",
            reason: RELAY_DOWN_MESSAGE.replace("{name}", agent.name),
          });
          continue;
        }
        if (ours) {
          // Asked per bot, because a person can point each one at a different connection, and
          // only for a bot this deployment runs.
          let header: string | undefined;
          try {
            header = await modelHeaderForActor?.(actor.id, agent.id);
          } catch (error) {
            if (!(error instanceof UnusableConnectionError)) throw error;
            // This one cannot run, and says why. The others on the roster can.
            registered.set(agent.id, {
              id: agent.id,
              name: agent.name,
              type: "unavailable",
              reason: error.message,
            });
            continue;
          }
          agent.headers = {
            ...agent.headers,
            "x-openbot-agent-token": managedAgent.token,
            ...(header ? { [MODEL_HEADER]: header } : {}),
          };
          if (header && modelHeaderForRun) {
            agent.headersForRun = (runId) => ({
              [MODEL_HEADER]: modelHeaderForRun(header, runId),
            });
          }
        }
      }
      registered.set(agent.id, agent);
    }
    for (const row of tombstones) {
      if (registered.has(row.id)) continue;
      registered.set(row.id, {
        id: row.id,
        name: row.name,
        type: "unavailable",
        reason: `${row.name} has been deleted and can no longer run. Its conversations remain readable.`,
      });
    }

    return [...registered.values()];
  };
}

/** Keep the existing pathname slash tolerance without erasing query or fragment differences. */
function managedEndpointIdentity(value: string | URL): string | undefined {
  try {
    const endpoint = new URL(value);
    endpoint.pathname = endpoint.pathname.replace(/\/+$/, "");
    return endpoint.toString();
  } catch {
    // An invalid stored URL is not a managed endpoint; it must not abort another agent's load.
    return undefined;
  }
}

function selectActiveAgents(database: Database, actor: AgentActor) {
  return database
    .select({
      id: agents.id,
      name: agents.name,
      type: agents.type,
      configuration: agents.configuration,
      title: agentProfiles.title,
      roleDescription: agentProfiles.roleDescription,
      persona: agentProfiles.persona,
      ownerUserId: agentProfiles.ownerUserId,
      isPrimary: agentProfiles.isPrimary,
    })
    .from(agents)
    .innerJoin(agentProfiles, eq(agentProfiles.agentId, agents.id))
    .where(
      and(
        isNull(agentProfiles.deletedAt),
        // The same rule as the roster, so a coworker a person cannot see is a coworker they cannot
        // run. Defined once in accounts/visibility.ts.
        visibleAgentProfiles(database, actor),
      ),
    );
}

/**
 * Deleted coworkers the caller still has history with.
 *
 * Registered so Intelligence can restore the thread the person is reading. Membership of a channel
 * the agent worked in is what authorizes this, not the profile's visibility, which is why deleting
 * a coworker leaves its conversations readable instead of erasing them.
 */
function selectTombstoneAgents(database: Database, actor: AgentActor) {
  return database
    .selectDistinct({ id: agents.id, name: agents.name })
    .from(agents)
    .innerJoin(agentProfiles, eq(agentProfiles.agentId, agents.id))
    .innerJoin(channelAgents, eq(channelAgents.agentId, agents.id))
    .innerJoin(
      channels,
      and(eq(channels.id, channelAgents.channelId), isNull(channels.deletedAt)),
    )
    .innerJoin(
      channelMemberships,
      and(
        eq(channelMemberships.channelId, channelAgents.channelId),
        eq(channelMemberships.userId, actor.id),
      ),
    )
    .where(isNotNull(agentProfiles.deletedAt));
}
