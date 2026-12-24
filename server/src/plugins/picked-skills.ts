import type { RunAgentInput } from "@ag-ui/client";
import { readPickedSkillId } from "../../../shared/picked-skill";
import { firedInstruction } from "../../../shared/routine-firing";
import { textOf } from "../agents/message-text";
import type { SelectableSkill } from "./selection";

/**
 * The skills a person picked in this conversation, put in front of an employee that runs here.
 *
 * WHY THE SERVER DOES IT. The browser sends a picked skill's text as a system message, and an
 * employee that runs in this process is never shown a system message that came with the request: the
 * runtime drops them all, and turning that off would let whoever writes the request write the
 * employee's instructions. So only the NAME is taken from the conversation, and the text comes from
 * what this employee holds, read for this request.
 *
 * WHERE THE NAME COMES FROM. The id the message box gave that system message (`shared/picked-skill.ts`),
 * or a routine's own instruction. Never the words of a message: they can be an email the person pasted,
 * and some messages stored as the person's are written by this server, such as handed-over work, a
 * colleague's answer or the outcome of something approved.
 *
 * A name it does not hold adds nothing. Holding a skill is a grant somebody with the right to give it
 * gave, so naming one here reaches no text and no ability the employee did not already have.
 */

/** `/slug` on its own in a routine's instruction: not a part of an address, a path or another word. */
const NAMED =
  /(?<=^|[\s(«"'])\/([a-z0-9][a-z0-9-]{0,38}[a-z0-9])(?![\p{L}\p{N}_/-]|\.\w)/gu;

function namedBy(message: RunAgentInput["messages"][number]): string[] {
  if (message.role === "system") {
    const slug = readPickedSkillId(message.id);
    return slug ? [slug] : [];
  }
  if (message.role !== "user") return [];
  const instruction = firedInstruction(message.id, textOf(message.content));
  return instruction === null
    ? []
    : [...instruction.matchAll(NAMED)].map(([, slug = ""]) => slug);
}

/**
 * How many skills one run carries at most, the most recently picked first. A conversation keeps the
 * skill it was started with, because most skills begin by asking for something and the answer comes in
 * the next message, but a long one must not carry every skill it ever used.
 */
const MOST = 3;

function pickedSkills(
  messages: RunAgentInput["messages"],
  skills: readonly SelectableSkill[],
): SelectableSkill[] {
  const held = new Map(skills.map((skill) => [skill.slug, skill]));
  const picked = new Set<SelectableSkill>();
  for (const message of [...messages].reverse()) {
    for (const slug of namedBy(message)) {
      const skill = held.get(slug);
      if (skill?.instructions) picked.add(skill);
      if (picked.size === MOST) return [...picked];
    }
  }
  return [...picked];
}

/** The run with the picked skills' own text added, or the run itself when none was picked. */
export function withPickedSkills(
  input: RunAgentInput,
  skills: readonly SelectableSkill[],
): RunAgentInput {
  const picked = pickedSkills(input.messages, skills);
  if (picked.length === 0) return input;
  return {
    ...input,
    context: [
      ...(input.context ?? []),
      ...picked.map((skill) => ({
        description: `Skill /${skill.slug} (${skill.title}), picked by the person. Follow it for the task they gave with it, within your role`,
        value: skill.instructions ?? "",
      })),
    ],
  };
}
