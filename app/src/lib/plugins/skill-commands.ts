import { type QueryClient, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { CommandOption } from "@/components/channels/composer";
import { tNow } from "@/lib/i18n";
import { agentPluginsQueryOptions } from "@/lib/plugins/queries";

/**
 * Granted skills as `/` menu commands. Each one inserts a chip, not composer text.
 */
export function useSkillCommands(agentId: string): CommandOption[] {
  const { data } = useQuery(agentPluginsQueryOptions(agentId));

  return useMemo(
    () =>
      (data?.skills ?? []).map((skill) => ({
        id: skill.slug,
        name: skill.slug,
        description: skill.summary || skill.title,
        /*
         * A CHIP, NOT AN EXPANSION. `prompt` used to paste the skill's whole instruction into the
         * box, which meant a person watched a paragraph they did not write appear over the message
         * they were typing, and had to scroll past it to reach their own words.
         *
         * The chip stays, one token wide, and `channel-chat` reads `draft.commandIds` on send and
         * puts the instruction in front of the run. Nothing is hidden by this that was not already:
         * the instruction is the skill's own text, visible on the skills page, and a skill is an
         * instruction rather than a capability — it can only ask for tools the Bot already holds.
         */
        kind: "chip" as const,
        /*
         * Carried on the option rather than looked up again at send time. `applyCommandChips` only
         * substitutes `prompt` for `kind: "prompt"`, so on a chip this is inert payload, and the
         * alternative is a second query racing the first for the same rows.
         */
        prompt: skill.instructions,
      })),
    [data],
  );
}

/** A skill picked for a message: its name, and what it says to an employee at its own address. */
export type PickedSkill = { slug: string; instructions: string };

/** A message that opens with a skill's name typed out, without the menu. */
const OPENS_WITH =
  /^\/([a-z0-9][a-z0-9-]{0,38}[a-z0-9])(?=$|[\s,:;!?]|\.(?:\s|$))/;

/**
 * The skill a message opens with, typed rather than picked, or none. Only the opening counts: a name
 * further in can be part of something the person pasted, and pasting an email picks nothing.
 */
export function typedSlug(draft: {
  text: string;
  commandIds: readonly string[];
}): string | null {
  const slug = OPENS_WITH.exec(draft.text)?.[1];
  return slug && !draft.commandIds.includes(slug) ? slug : null;
}

/**
 * The skills picked for a message, read from the employee the message is going to.
 *
 * A message can leave for somebody other than the employee whose `/` menu it was written with: an
 * `@` sends it to the one it names. A skill is a grant to one employee, so theirs is the list that
 * counts. One they do not hold stops the message rather than being dropped from it, because a
 * message that goes out naming a skill nobody was given reads as if the skill had been used. A name
 * that was only typed may be no skill at all, so that one is left as the words it is.
 */
export async function heldSkills(
  queryClient: QueryClient,
  agentId: string,
  draft: { text: string; commandIds: readonly string[] },
): Promise<PickedSkill[]> {
  const typed = typedSlug(draft);
  if (draft.commandIds.length === 0 && typed === null) return [];
  const { skills } = await queryClient.fetchQuery(
    agentPluginsQueryOptions(agentId),
  );
  const held = (slug: string) => skills.find((skill) => skill.slug === slug);
  const picked = draft.commandIds.map((slug) => {
    const skill = held(slug);
    if (!skill) {
      throw new Error(
        tNow(
          "The digital employee you are writing to does not have the skill /{slug}. Remove the skill from your message, or choose another digital employee.",
          { slug },
        ),
      );
    }
    return skill;
  });
  const opened = typed === null ? undefined : held(typed);
  return opened ? [opened, ...picked] : picked;
}
