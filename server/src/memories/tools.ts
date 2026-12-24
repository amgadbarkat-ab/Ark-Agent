import { z } from "zod";
import { type AuditStore, recordAuditEvent } from "../audit";
import { type GrantedTool, REFUSAL_MARKER } from "../plugins/tools";
import {
  MemoryRefusedError,
  type MemoryStore,
  THIS_CONVERSATION_ONLY,
} from "./store";

/**
 * How a digital employee keeps something in mind, and lets it go.
 *
 * Two tools and no search: what it remembers is in front of it on every run (see `memoryGuidance`),
 * so there is nothing to look up. It may only forget its own memories, never a colleague's, even
 * though both belong to the same person; the person, and the lead through the Requests inbox, are
 * who change anyone else's.
 *
 * Refusals are sentences the model can say, never throws.
 */

const remember = z.object({
  content: z
    .string()
    .describe(
      "One short sentence to keep in mind. Never a password, key or card number",
    ),
});

const forget = z.object({
  id: z.string().describe("The id at the start of the memory's line"),
});

export function memoryTools(options: {
  store: Pick<MemoryStore, "add" | "list" | "remove">;
  botId: string;
  actorId: string;
  auditStore?: AuditStore;
}): GrantedTool[] {
  const { store, botId, actorId, auditStore } = options;
  /**
   * A refusal, on the administrator's record too. The store writes the row for a memory that was
   * kept or let go; nothing but this says that one was asked for and declined. Never its text.
   */
  const refuse = async (tool: string, reason: string): Promise<string> => {
    if (auditStore) {
      await recordAuditEvent(auditStore, {
        eventType: "memory.refused",
        targetType: "agent",
        targetId: botId,
        actorUserId: actorId,
        payload: { bot: botId, tool, reason },
      });
    }
    return `${REFUSAL_MARKER} ${reason}`;
  };
  return [
    {
      name: "memory_remember",
      ref: "memory/remember",
      description: `Keep one short thing in mind for next time, such as a preference, a name or a standing rule. You will see it at the start of every later conversation. ${THIS_CONVERSATION_ONLY}`,
      parameters: remember,
      execute: async (args) => {
        const parsed = remember.safeParse(args);
        if (!parsed.success) {
          return refuse(
            "memory_remember",
            "Say what to remember, in one short sentence.",
          );
        }
        try {
          const kept = await store.add({
            ownerUserId: actorId,
            agentId: botId,
            content: parsed.data.content,
            source: "agent",
          });
          return `Remembered (${kept.id}).`;
        } catch (error) {
          if (error instanceof MemoryRefusedError) {
            return refuse("memory_remember", error.message);
          }
          throw error;
        }
      },
    },
    {
      name: "memory_forget",
      ref: "memory/forget",
      description:
        "Let go of one of your own memories, by the id at the start of its line, when it is no longer true or the person asks you to.",
      parameters: forget,
      execute: async (args) => {
        const parsed = forget.safeParse(args);
        if (!parsed.success) {
          return refuse(
            "memory_forget",
            "Give the id of the memory to forget.",
          );
        }
        const own = await store.list(actorId, botId);
        if (!own.some((memory) => memory.id === parsed.data.id)) {
          return refuse("memory_forget", "You have no memory with that id.");
        }
        await store.remove(actorId, parsed.data.id);
        return "Forgotten.";
      },
    },
  ];
}
