/**
 * How the browser tells the server which skill a person picked, as data and not as words.
 *
 * The id of the message that carries the skill names it. A name found in the text of a conversation
 * says nothing about who chose it: the text can be an email somebody pasted, or a colleague's answer.
 * An id is written by the message box, when a person picks from its menu or opens a message with the
 * skill's name, and by nothing that reads or repeats text.
 *
 * It is only a name. The server gives the employee a skill's text from its own list, and only for a
 * skill that employee holds.
 */
const PICKED = "picked-skill:";

export function pickedSkillId(slug: string, unique: string): string {
  return `${PICKED}${slug}:${unique}`;
}

/** The skill a message id names, or null when it names none. */
export function readPickedSkillId(id: unknown): string | null {
  if (typeof id !== "string" || !id.startsWith(PICKED)) return null;
  const end = id.indexOf(":", PICKED.length);
  return end > PICKED.length ? id.slice(PICKED.length, end) : null;
}
