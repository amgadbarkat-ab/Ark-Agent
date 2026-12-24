import type { Attachment } from "@copilotkit/react-core/v2";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ComposerDraft } from "@/components/channels/composer";
import { uploadToChannel } from "@/components/channels/composer/attachments";
import {
  stashCarriedDraft,
  stashFirstMessage,
} from "@/components/channels/transcript-messages";
import { client, tryClient } from "@/lib/client";
import { tNow } from "@/lib/i18n";
import { newId } from "@/lib/new-id";
import { heldSkills } from "@/lib/plugins/skill-commands";
import {
  createChannelMutationOptions,
  deleteChannelMutationOptions,
} from "./mutations";
import { channelKeys } from "./queries";
import { routeMessage } from "./route";

/**
 * Start a channel with a coworker the person chose themselves, and say so first.
 *
 * A conversation that was routed has a `channel.routed` row saying where it went and why; one whose
 * coworker the person picked must have one too, or the trail reads as if the row failed to write.
 * The home composer told the server about an `@` choice; a coworker picked in the To: field of
 * `/channel/new` — the sidebar's +, a coworker's card, its profile — was never told to anybody. The
 * two screens now share this one sequence: record, then start.
 *
 * The record is told before the channel exists, the way the routed path records before a channel is
 * pinned, and its answer is thrown away: the person already decided and nothing here may change
 * that. Failing to write the row must not stop the conversation, so a rejection is swallowed whole.
 * Pure so the sequence can be tested; the hook below binds it to the real calls.
 */
export async function startWithChosen(input: {
  agentId: string;
  text: string;
  record: (text: string, agentId: string) => Promise<unknown>;
  start: (agentId: string, text: string) => Promise<void>;
}): Promise<void> {
  await input.record(input.text, input.agentId).catch(() => undefined);
  await input.start(input.agentId, input.text);
}

/**
 * A file staged in one conversation, read back so it can be stored in another.
 *
 * A stored file belongs to the conversation it was added to, and the server serves a turn only the
 * files of its own. So a message that leaves for a new conversation takes a copy, and the one left
 * behind is deleted once every copy is stored.
 */
async function readStagedFile(attachment: Attachment) {
  const name = attachment.filename ?? "file";
  const response = await client(attachment.source.value, {
    fallback: tNow('Could not upload "{name}".', { name }),
  });
  const blob = await response.blob();
  return {
    attachment,
    file: new File([blob], name, {
      type: attachment.source.mimeType ?? blob.type,
    }),
  };
}

/** The parts of a draft that have to reach the conversation it starts. */
type FirstDraft = Pick<ComposerDraft, "text" | "commandIds" | "attachments">;

/**
 * Start a channel from a just-submitted first message, then navigate there.
 *
 * Ordering matters: create, seed the channel cache, stash the first message, then navigate. That
 * keeps the first message visible while the channel thread joins.
 */
export function useStartChannel(
  options: {
    /** What is in the sending screen's box now, carried into the conversation it opens. */
    typedSince?: () => string;
  } = {},
) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const createChannel = useMutation(createChannelMutationOptions(queryClient));
  const deleteChannel = useMutation(deleteChannelMutationOptions(queryClient));

  /**
   * Everything that can refuse this message, before a conversation exists for it. The skills are
   * read from the employee it is going to, who may not be the one whose menu they were picked from.
   */
  const prepare = async (agentId: string, draft: FirstDraft) => ({
    text: draft.text,
    skills: await heldSkills(queryClient, agentId, draft),
    files: await Promise.all(draft.attachments.map(readStagedFile)),
  });

  const begin = async (
    agentId: string,
    { files, ...message }: Awaited<ReturnType<typeof prepare>>,
  ) => {
    const channel = await createChannel.mutateAsync([agentId]);
    queryClient.setQueryData(channelKeys.detail(channel.id), channel);
    const upload = uploadToChannel(channel.id, newId());
    const attachments = await Promise.all(
      files.map(async ({ attachment, file }) => {
        const { metadata, ...source } = await upload(file);
        return { ...attachment, metadata, source };
      }),
    ).catch(async (failed) => {
      // The message goes back in the box, so the conversation made for it goes too. If that also
      // fails, an empty one is left, and the person still has to hear about the file.
      await deleteChannel.mutateAsync(channel.id).catch(() => undefined);
      throw failed;
    });
    for (const { attachment } of files) {
      // Nothing waits for this or reports it: the copy is what the message carries, and an original that
      // could not be deleted now is cleared by the server a day later like any unsent file.
      void tryClient(attachment.source.value, { method: "DELETE" }).catch(
        () => undefined,
      );
    }
    stashFirstMessage(channel.id, { ...message, attachments });
    // Read at the last moment, so everything typed while the employee was picked and the channel
    // created comes along.
    const typed = options.typedSince?.().trim();
    if (typed) stashCarriedDraft(channel.id, typed);
    await navigate({
      params: { channelId: channel.id },
      replace: true,
      to: "/channel/$channelId",
    });
  };

  return {
    pending: createChannel.isPending,
    start: async (agentId: string, draft: FirstDraft) =>
      begin(agentId, await prepare(agentId, draft)),
    /** `start`, for a coworker the person chose: the choice is recorded first. */
    startChosen: async (agentId: string, draft: FirstDraft) => {
      const message = await prepare(agentId, draft);
      await startWithChosen({
        agentId,
        text: draft.text,
        record: routeMessage,
        start: (chosen) => begin(chosen, message),
      });
    },
  };
}
