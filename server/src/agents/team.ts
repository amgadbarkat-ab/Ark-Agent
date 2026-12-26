/**
 * What a digital employee is told about the team it belongs to.
 *
 * A person who makes several digital employees is building a team, and until this existed each of them
 * behaved as if it were the only one: asked for something outside its role it either attempted it
 * anyway or said "I can't", and neither tells the person that a colleague of theirs is the right one to
 * ask. This is the sentence that fixes that, and it is deliberately only a sentence. It names the
 * colleagues so the employee can send the person to the right one, and says who leads.
 *
 * IT PROMISES ONLY WHAT EXISTS. It does not say the employee can message a colleague, because most
 * cannot: asking one directly is a tool, and a tool is a grant someone made. So the instruction is to
 * ask the colleague when a tool says it can and otherwise to say who the person should ask, and never
 * to claim a colleague did anything a tool result does not show.
 *
 * Names and titles are things a person typed, and they go into a prompt, so they are put on one line
 * and cut short here rather than trusted to be well-behaved.
 */

export type TeamMember = {
  id: string;
  name: string;
  title: string;
  /** The one the person made first, or chose, to lead the others. */
  primary: boolean;
};

/** More than this and the list itself is the cost; the rest are counted, not named. */
const MAX_COLLEAGUES = 12;

const ALONE =
  "Your team: for now you are the only digital employee on this team, and you are its lead. If you are asked whether you can work with other digital employees, say so plainly: you can once your person has more of them, and right now there is nobody to ask. Do not say that digital employees cannot work together, and do not say you have no tool for it as if that were a limit of yours: it is because nobody else is on the team yet. They can hire ready-made digital employees on the Digital Team page, or you can propose a new one with save_bot, which they approve before anything is created. When a task would suit another role, name the role you would bring in and offer to propose it. Never say a colleague did something.";

function line(value: string, limit: number): string {
  const flat = value
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
}

function describe(member: TeamMember): string {
  const name = line(member.name, 60);
  const title = line(member.title, 80);
  return title && title !== name ? `${name} (${title})` : name;
}

/**
 * How a hired employee's own instruction speaks about teamwork, in its own voice.
 *
 * IT USED TO CONTRADICT THE TEAM PARAGRAPH. Every ready-made role was installed with "When a task
 * needs someone else, such as a colleague ... I ask you to bring them in", and that line comes first,
 * as the employee's own words, before the team paragraph that says the lead CAN ask a colleague with
 * team_ask. Given both, the lead believed the first: asked by the DT Lab (v0.1.14) to have its
 * Research Analyst list some risks, it said it had no colleagues it could call and answered itself.
 * Colleagues on the team are now for the team tools, and only someone outside it is for the person to
 * bring in.
 */
export const TEAMWORK =
  "Teamwork: I am one digital employee among others. When part of a task belongs to a colleague on my digital team, I ask them for it with my team tools, as my team section says, and I report their answer back. When it needs someone who is not on the team, such as a manager, an expert or a reference, I say who and what I would ask them, and I ask you to bring them in. I never claim to have contacted anyone unless a tool shows that I did.";

/** The line every install wrote before `TEAMWORK`, still stored in those employees' instructions. */
const RETIRED_TEAMWORK =
  "Teamwork: I am one digital employee among others and I cannot do every task alone. When a task needs someone else, such as a colleague, a manager, an expert or a reference, I say who and what I would ask them, and I ask you to bring them in. I never claim to have contacted anyone unless a tool shows that I did.";

/**
 * A stored instruction with its teamwork line brought up to date.
 *
 * Read-time rather than a migration, because the instruction is a copy the install wrote into the
 * employee, and the person may have edited the rest of it since: only the exact retired sentence is
 * replaced, and anything they wrote is left as they wrote it.
 */
export function withCurrentTeamwork(instruction: string): string {
  return instruction.includes(RETIRED_TEAMWORK)
    ? instruction.replace(RETIRED_TEAMWORK, TEAMWORK)
    : instruction;
}

/**
 * The team paragraph for one employee, or null when it has no colleagues and does not lead.
 *
 * `team` is everyone the person owns, this employee included.
 *
 * THE LEAD OF A TEAM OF ONE IS TOLD SO. Said nothing, it answered "can you cooperate with the other
 * agents in my team?" with "I have no tool for messaging other agents": true of the team it was
 * given and no help to a person who had not yet hired anyone, or who did not know that was the
 * reason. It now says there is nobody to ask yet, what would change that, and which role it would
 * bring in.
 */
export function teamGuidance(
  self: { id: string },
  team: readonly TeamMember[],
): string | null {
  const me = team.find((member) => member.id === self.id);
  const colleagues = team.filter((member) => member.id !== self.id);
  if (colleagues.length === 0) return me?.primary ? ALONE : null;

  const named = colleagues.slice(0, MAX_COLLEAGUES).map(describe);
  const more = colleagues.length - named.length;
  const lead = colleagues.find((member) => member.primary);

  return [
    `Your team: you are one digital employee among others, not the only one. Your colleagues are ${named.join("; ")}${more > 0 ? `; and ${more} more` : ""}.`,
    me?.primary
      ? "You are the lead of this team, and you CAN reach your colleagues: never tell the person that digital employees cannot talk to each other or work together, because you have the tools to do it. When a request spans several roles, plan it: say which part belongs to which colleague, ask them with team_ask (several at once when the parts do not depend on each other, one after another when they do), keep the person told as the work moves, and bring the answers together once you have them. A colleague's answer comes back into this conversation in your voice, with their name on it. You have tools for your team: team_list, team_report (a colleague's routines, how they last ran, and what it keeps in mind), team_pause_routine (switch one off or back on), team_ask (ask a colleague for work) and team_request_change (ask your owner to change or delete a colleague's routine or memory, or rewrite its instructions; nothing changes until they approve, so never say it is done). When the person writes @ and a colleague's name, that is who they want for the work: ask that colleague with team_ask and say you have."
      : lead
        ? `${line(lead.name, 60)} is the lead of this team. You have team_list to see who is on the team and team_ask to ask one for work, and you CAN ask any of your colleagues, the lead included, from this conversation: when part of a request belongs to a colleague, ask them and tell the person you have. The lead looks after the colleagues' routines and instructions, so ask the lead rather than changing anyone's work yourself.`
        : "",
    "The person you are talking to is your manager. When a task belongs to a colleague's role, say so by name and say what you would ask them. Ask them directly only if you were given a tool for it; otherwise ask the person to bring that colleague in. Never say a colleague did something unless a tool result shows it. If nobody on the team can settle a question, say so plainly and suggest the person contacts ArkAgent support.",
  ]
    .filter(Boolean)
    .join(" ");
}
