/**
 * What "Train your agents" sends to BlackArk, made on the customer's own computer.
 *
 * WHAT IS IN IT. The goal and the business context the administrator wrote, and for each chosen digital
 * employee its name, title, instructions, skills, the names of its tools and what it remembers. With the
 * tick, that administrator's own one-to-one conversations with it. Every text goes through `maskText`.
 *
 * WHAT IS NOT. Keys, passwords and connected accounts (they are in the vault, which is not read here),
 * other employees, group conversations, and anything that belongs to another person: an administrator
 * may choose a colleague's employee, but its memories and its conversations are the colleague's.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { canManageAgent } from "../agents/profile-policy";
import type { AgentProfileStore } from "../agents/profile-store";
import type { AgentActor } from "../agents/profile-types";
import { oneToOneConversations, saidBy } from "../chat-summary/service";
import type { Database } from "../db/client";
import { agentMemories, mcpServers, pluginGrants, skills } from "../db/schema";
import type { ConversationService } from "../privacy/conversations";
import { maskText } from "./mask";

/**
 * The most one package may hold, as it travels (inside the request to blackark.uk, which takes 4 MB).
 * Conversations are taken newest first until it is full.
 */
export const MAX_PACKAGE_BYTES = 2_500_000;
/** Text inside JSON inside JSON: what it takes on the way. */
const onTheWay = (value: unknown) =>
  Buffer.byteLength(JSON.stringify(JSON.stringify(value)));

export type TrainingLine = { who: "person" | "employee"; text: string };

export type TrainingPackage = {
  format: 1;
  goal: string;
  context: string;
  months: number;
  agents: Array<{
    name: string;
    title: string;
    instructions: string;
    skills: Array<{ name: string; summary: string; instructions: string }>;
    tools: string[];
    memories: string[];
    /** Absent when the administrator did not tick it, or the employee is a colleague's. */
    conversations?: TrainingLine[][];
  }>;
  /** Conversations left out because the package was full. */
  conversationsLeftOut: number;
};

export type TrainingInput = {
  agentIds: string[];
  goal: string;
  context: string;
  months: number;
  includeChats: boolean;
};

/** An employee that is not there, not this administrator's to send, or more than fits. */
export class TrainingAgentError extends Error {}

export async function buildTrainingPackage(
  dependencies: {
    database: Database;
    profiles: Pick<AgentProfileStore, "get">;
    conversations: ConversationService;
    maxBytes?: number;
  },
  actor: AgentActor,
  input: TrainingInput,
): Promise<TrainingPackage> {
  const { database, profiles, conversations } = dependencies;
  const out: TrainingPackage = {
    format: 1,
    goal: maskText(input.goal),
    context: maskText(input.context),
    months: input.months,
    agents: [],
    conversationsLeftOut: 0,
  };
  const waiting: Array<{ index: number; threadId: string; at: number }> = [];

  for (const id of new Set(input.agentIds)) {
    const profile = await profiles.get(actor, id);
    // An employee nobody owns is the product's own.
    if (
      !profile ||
      profile.ownerUserId === null ||
      !canManageAgent(actor, profile)
    )
      throw new TrainingAgentError(
        "One of these digital employees is not there any more, or cannot be sent for training.",
      );
    const own = profile.ownerUserId === actor.id;
    const grants = await database
      .select({ kind: pluginGrants.kind, ref: pluginGrants.ref })
      .from(pluginGrants)
      .where(eq(pluginGrants.agentId, id))
      .orderBy(asc(pluginGrants.ref));
    const skillIds = grants.filter((g) => g.kind === "skill").map((g) => g.ref);
    const held = skillIds.length
      ? await database
          .select({
            name: skills.title,
            summary: skills.summary,
            instructions: skills.instructions,
          })
          .from(skills)
          .where(inArray(skills.id, skillIds))
          .orderBy(asc(skills.title))
      : [];
    const memories = own
      ? await database
          .select({ content: agentMemories.content })
          .from(agentMemories)
          .where(
            and(
              eq(agentMemories.agentId, id),
              eq(agentMemories.ownerUserId, actor.id),
            ),
          )
          .orderBy(asc(agentMemories.createdAt))
      : [];
    out.agents.push({
      name: maskText(profile.name),
      title: maskText(profile.title),
      instructions: maskText(profile.persona ?? profile.roleDescription),
      skills: held.map((skill) => ({
        name: maskText(skill.name),
        summary: maskText(skill.summary),
        instructions: maskText(skill.instructions),
      })),
      tools: await toolNames(
        database,
        grants.filter((g) => g.kind === "mcp").map((g) => g.ref),
      ),
      memories: memories.map((memory) => maskText(memory.content)),
      ...(input.includeChats && own ? { conversations: [] } : {}),
    });
    if (input.includeChats && own)
      for (const one of await oneToOneConversations(database, actor.id, id))
        waiting.push({
          index: out.agents.length - 1,
          threadId: one.threadId,
          at: one.lastMessageAt?.getTime() ?? 0,
        });
  }

  // Newest first, so what is left out of a full package is the oldest.
  let left = (dependencies.maxBytes ?? MAX_PACKAGE_BYTES) - onTheWay(out);
  if (left < 0)
    throw new TrainingAgentError(
      "These digital employees' instructions and memories are more than one request can carry. Choose fewer of them.",
    );
  waiting.sort((a, b) => b.at - a.at);
  for (const [position, one] of waiting.entries()) {
    const lines = (await conversations.messages(one.threadId, actor.id))
      .map(saidBy)
      .filter((line): line is TrainingLine => line !== null)
      .map((line) => ({ who: line.who, text: maskText(line.text) }));
    if (lines.length === 0) continue;
    const size = onTheWay(lines) + 1;
    if (size > left) {
      out.conversationsLeftOut = waiting.length - position;
      break;
    }
    left -= size;
    out.agents[one.index]?.conversations?.push(lines);
  }
  return out;
}

/** "Server: tool", in the words the app uses, for grants written `<serverId>/<tool>`. */
async function toolNames(
  database: Database,
  refs: string[],
): Promise<string[]> {
  if (refs.length === 0) return [];
  const servers = await database
    .select({ id: mcpServers.id, title: mcpServers.title })
    .from(mcpServers)
    .where(
      inArray(mcpServers.id, [
        ...new Set(refs.map((ref) => ref.split("/")[0] ?? "")),
      ]),
    );
  const titles = new Map(servers.map((server) => [server.id, server.title]));
  return refs.map((ref) => {
    const [server = "", ...tool] = ref.split("/");
    return `${titles.get(server) ?? server}: ${tool.join("/")}`;
  });
}
