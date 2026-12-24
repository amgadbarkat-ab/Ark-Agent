import { describe, expect, test } from "bun:test";
import {
  defaultAgentId,
  defaultAgentProfile,
  PICKED_HARNESS_AGENT_ID,
  untaggedRecipient,
} from "@/lib/agents/default-agent";
import type { AgentProfile } from "@/lib/agents/queries";

function agent(id: string, name = id): AgentProfile {
  return {
    runLocation: "cloud",
    avatarSeed: id,
    avatarImage: null,
    builtIn: id === "general-assistant",
    canManage: true,
    endpoint: id === PICKED_HARNESS_AGENT_ID ? "http://127.0.0.1:4201" : null,
    hasAuth: false,
    hasCallbackToken: false,
    hidden: false,
    id,
    mine: true,
    name,
    roleDescription: "Role",
    systemOwned: false,
    title: name,
    visibility: "private",
  };
}

describe("default agent selection", () => {
  test("prefers the person's own primary, the lead of their team, over every other default", () => {
    const lead = {
      ...agent("agent_coo", "Chief of Operations"),
      primary: true,
    };
    const roster = [
      agent(PICKED_HARNESS_AGENT_ID, "LangGraph"),
      agent("general-assistant", "General Assistant"),
      lead,
      agent("agent_support", "Customer Support"),
    ];
    expect(defaultAgentId(roster)).toBe("agent_coo");
    expect(untaggedRecipient(roster)?.id).toBe("agent_coo");
  });

  test("does not take somebody else's primary as this person's", () => {
    const theirs = {
      ...agent("agent_their_lead"),
      primary: true,
      mine: false,
    };
    expect(defaultAgentId([theirs, agent(PICKED_HARNESS_AGENT_ID)])).toBe(
      PICKED_HARNESS_AGENT_ID,
    );
  });

  test("prefers the picked harness over the first visible agent", () => {
    const chosen = defaultAgentProfile([
      agent("general-assistant", "General Assistant"),
      agent(PICKED_HARNESS_AGENT_ID, "LangGraph"),
    ]);

    expect(chosen?.id).toBe(PICKED_HARNESS_AGENT_ID);
    expect(
      defaultAgentId([
        agent("general-assistant"),
        agent(PICKED_HARNESS_AGENT_ID),
      ]),
    ).toBe(PICKED_HARNESS_AGENT_ID);
  });

  test("falls back to the first agent when no picked harness exists", () => {
    expect(
      defaultAgentId([agent("general-assistant"), agent("researcher")]),
    ).toBe("general-assistant");
  });

  test("returns undefined when the roster is still absent", () => {
    expect(defaultAgentId(undefined)).toBeUndefined();
  });
});

describe("who a message that names nobody goes to", () => {
  const picked = agent(PICKED_HARNESS_AGENT_ID, "LangGraph");
  const general = agent("general-assistant", "General Assistant");
  const other = agent("researcher", "Researcher");

  test("the General Assistant, never the one picked in setup", () => {
    expect(untaggedRecipient([picked, other, general])?.id).toBe(
      "general-assistant",
    );
  });

  test("the only one there is, and nobody when there are several to choose from", () => {
    expect(untaggedRecipient([picked])?.id).toBe(PICKED_HARNESS_AGENT_ID);
    expect(untaggedRecipient([picked, other])).toBeUndefined();
    expect(untaggedRecipient(undefined)).toBeUndefined();
  });
});
