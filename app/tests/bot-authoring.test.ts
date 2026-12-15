import { expect, test } from "bun:test";
import { mayProposeCoworkers } from "@/lib/agents/proposal";

/**
 * Who is offered the tools to propose a new digital employee in a conversation (save_bot and the
 * three that read the roster). Amgad's test, 15 Dec 2026: the team's lead, told by its own
 * instruction that it can propose one, answered that it had no such tool, because only a Bot holding
 * the bot-creator skill was offered them, and no digital employee made on the desktop holds it.
 * The person still approves every proposal on a card before anything is created.
 */
const lead = { id: "lead-1", primary: true };
const colleague = { id: "other-1", primary: false };

test("the lead of an administrator's team may propose a coworker", () => {
  expect(
    mayProposeCoworkers({
      skills: [],
      botId: "lead-1",
      agents: [lead, colleague],
      admin: true,
    }),
  ).toBe(true);
});

test("any Bot holding the bot-creator skill still may, as before", () => {
  expect(
    mayProposeCoworkers({
      skills: ["bot-creator"],
      botId: "other-1",
      agents: [lead, colleague],
      admin: false,
    }),
  ).toBe(true);
});

test("another employee does not, and neither does a staff sub-profile's lead", () => {
  expect(
    mayProposeCoworkers({
      skills: [],
      botId: "other-1",
      agents: [lead, colleague],
      admin: true,
    }),
  ).toBe(false);
  expect(
    mayProposeCoworkers({
      skills: [],
      botId: "lead-1",
      agents: [lead, colleague],
      admin: false,
    }),
  ).toBe(false);
});
