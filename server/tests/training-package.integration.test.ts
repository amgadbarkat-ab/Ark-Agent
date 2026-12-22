import { afterAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { createAgentProfileStore } from "../src/agents/profile-store";
import { createDatabase } from "../src/db/client";
import {
  agentMemories,
  agentProfiles,
  agents,
  channelAgents,
  channelMemberships,
  channels,
  intelligenceChannelMappings,
  mcpServers,
  pluginGrants,
  skills,
  users,
} from "../src/db/schema";
import type { ConversationService } from "../src/privacy/conversations";
import {
  buildTrainingPackage,
  TrainingAgentError,
} from "../src/training/package";
import { TEST_POOL, testDatabaseUrl } from "./support/database";

const database = createDatabase(testDatabaseUrl(), TEST_POOL);
const made = {
  users: [] as string[],
  agents: [] as string[],
  channels: [] as string[],
  servers: [] as string[],
  skills: [] as string[],
};
afterAll(async () => {
  if (made.channels.length)
    await database.delete(channels).where(inArray(channels.id, made.channels));
  if (made.skills.length)
    await database.delete(skills).where(inArray(skills.id, made.skills));
  if (made.servers.length)
    await database
      .delete(mcpServers)
      .where(inArray(mcpServers.id, made.servers));
  if (made.agents.length)
    await database.delete(agents).where(inArray(agents.id, made.agents));
  if (made.users.length)
    await database.delete(users).where(inArray(users.id, made.users));
  await database.$client.close();
});

const threads: Record<string, unknown[]> = {};
const conversations: ConversationService = {
  threads: async () => [],
  messages: async (threadId) => threads[threadId] ?? [],
  remove: async () => {},
};
const profiles = createAgentProfileStore(database);
const build = (
  actorId: string,
  agentIds: string[],
  more: { includeChats?: boolean; maxBytes?: number } = {},
) =>
  buildTrainingPackage(
    {
      database,
      profiles,
      conversations,
      ...(more.maxBytes ? { maxBytes: more.maxBytes } : {}),
    },
    { id: actorId, role: "admin" },
    {
      agentIds,
      goal: "Answer faster. Call me on 6912345678.",
      context: "A clinic in Athens, info@clinic.example",
      months: 3,
      includeChats: more.includeChats ?? false,
    },
  );

async function person() {
  const id = `user-${randomUUID()}`;
  await database
    .insert(users)
    .values({ id, email: `${id}@example.test`, name: "Maria" });
  made.users.push(id);
  return id;
}

async function employee(ownerUserId: string | null, name = "Front Desk") {
  const id = `agent-${randomUUID()}`;
  await database.insert(agents).values({
    id,
    name,
    type: "built_in",
    configuration: { key: "sk-hidden" },
  });
  await database.insert(agentProfiles).values({
    agentId: id,
    ownerUserId,
    title: "Reception",
    roleDescription: "Answers customers.",
    persona: "Answer politely. The password: hunter2.",
    avatarSeed: id,
    visibility: "private",
  });
  made.agents.push(id);
  return id;
}

async function conversation(
  userId: string,
  agentIds: string[],
  at: string,
  text: string,
) {
  const channelId = `ch-${randomUUID()}`;
  const threadId = randomUUID();
  made.channels.push(channelId);
  await database.insert(channels).values({
    id: channelId,
    name: "Chat",
    description: "",
    lastMessageAt: new Date(at),
  });
  await database.insert(channelMemberships).values({ channelId, userId });
  for (const agentId of agentIds)
    await database.insert(channelAgents).values({ channelId, agentId });
  await database
    .insert(intelligenceChannelMappings)
    .values({ userId, channelId, threadId });
  threads[threadId] = [
    { role: "user", content: text },
    { role: "tool", content: "tool output that never leaves" },
    { role: "assistant", content: [{ type: "text", text: "Done." }] },
  ];
}

const remember = (agentId: string, ownerUserId: string, content: string) =>
  database
    .insert(agentMemories)
    .values({ id: randomUUID(), agentId, ownerUserId, content });

test("an employee's set-up goes, masked, with its skills, tool names and memories", async () => {
  const maria = await person();
  const desk = await employee(maria);
  const serverId = `srv-${randomUUID()}`;
  const skillId = `skill-${randomUUID()}`;
  made.servers.push(serverId);
  made.skills.push(skillId);
  await database.insert(mcpServers).values({
    id: serverId,
    title: "Calendar",
    vendor: "x",
    url: "https://calendar.example/mcp?key=secret",
  });
  await database.insert(skills).values({
    id: skillId,
    ownerUserId: maria,
    slug: skillId,
    title: "Book a visit",
    summary: "Books a visit.",
    instructions: "Write to desk@clinic.example first.",
  });
  await database.insert(pluginGrants).values([
    { kind: "mcp", ref: `${serverId}/find_slot`, agentId: desk },
    { kind: "skill", ref: skillId, agentId: desk },
  ]);
  await remember(desk, maria, "Mr Pappas prefers 2101234567.");

  const made_ = await build(maria, [desk, desk]);
  expect(made_).toEqual({
    format: 1,
    goal: "Answer faster. Call me on [phone].",
    context: "A clinic in Athens, [email]",
    months: 3,
    conversationsLeftOut: 0,
    agents: [
      {
        name: "Front Desk",
        title: "Reception",
        instructions: "Answer politely. The password: [key].",
        skills: [
          {
            name: "Book a visit",
            summary: "Books a visit.",
            instructions: "Write to [email] first.",
          },
        ],
        tools: ["Calendar: find_slot"],
        memories: ["Mr Pappas prefers [phone]."],
      },
    ],
  });
  const text = JSON.stringify(made_);
  for (const never of ["sk-hidden", "calendar.example", "hunter2", desk, maria])
    expect(text).not.toContain(never);
});

test("conversations go only with the tick: one-to-one, the administrator's own, without tool output", async () => {
  const maria = await person();
  const nikos = await person();
  const desk = await employee(maria);
  const other = await employee(maria, "Writer");
  await conversation(maria, [desk], "2026-12-01T10:00:00Z", "My mail a@b.gr");
  await conversation(maria, [desk, other], "2026-12-02T10:00:00Z", "A group");
  await conversation(nikos, [desk], "2026-12-03T10:00:00Z", "Private to Nikos");

  expect((await build(maria, [desk])).agents[0]?.conversations).toBeUndefined();
  expect(
    (await build(maria, [desk], { includeChats: true })).agents[0]
      ?.conversations,
  ).toEqual([
    [
      { who: "person", text: "My mail [email]" },
      { who: "employee", text: "Done." },
    ],
  ]);
});

test("a colleague's employee goes without the colleague's memories and conversations", async () => {
  const maria = await person();
  const nikos = await person();
  const his = await employee(nikos);
  await remember(his, nikos, "Nikos likes mornings.");
  await conversation(nikos, [his], "2026-12-03T10:00:00Z", "Private to Nikos");
  const [sent] = (await build(maria, [his], { includeChats: true })).agents;
  expect(sent?.name).toBe("Front Desk");
  expect(sent?.memories).toEqual([]);
  expect(sent?.conversations).toBeUndefined();
});

test("a full package leaves the oldest conversations out, and says how many", async () => {
  const maria = await person();
  const desk = await employee(maria);
  await conversation(maria, [desk], "2026-11-01T10:00:00Z", "old ".repeat(200));
  await conversation(maria, [desk], "2026-12-01T10:00:00Z", "new ".repeat(200));
  await conversation(maria, [desk], "2026-10-01T10:00:00Z", "older");
  const small = await build(maria, [desk], {
    includeChats: true,
    maxBytes: 1500,
  });
  expect(small.agents[0]?.conversations?.length).toBe(1);
  expect(small.agents[0]?.conversations?.[0]?.[0]?.text).toStartWith("new");
  expect(small.conversationsLeftOut).toBe(2);
});

test("an employee that is gone, or BlackArk's own, is refused", async () => {
  const maria = await person();
  const builtIn = await employee(null);
  for (const id of [builtIn, `agent-${randomUUID()}`])
    await expect(build(maria, [id])).rejects.toBeInstanceOf(TrainingAgentError);
});
