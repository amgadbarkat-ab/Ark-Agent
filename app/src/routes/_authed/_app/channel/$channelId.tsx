import { IconDeviceDesktop, IconSettings } from "@tabler/icons-react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";
import { z } from "zod";
import { AgentProfile } from "@/components/agents/agent-profile";
import { hasUnseenActivity } from "@/components/app-sidebar/app-sidebar";
import { ChannelAvatar } from "@/components/channels/avatar";
import { ChannelChat } from "@/components/channels/channel-chat";
import { ActivityLog } from "@/components/computer/activity-log";
import { ComputerView } from "@/components/computer/computer-view";
import { useNeedsYou } from "@/components/computer/needs-you";
import { DetailPanel } from "@/components/layout/detail-panel";
import { SidebarToggle } from "@/components/layout/sidebar-toggle";
import { Button } from "@/components/ui/button";
import { markChannelReadMutationOptions } from "@/lib/channels/mutations";
import {
  type AgentChannel,
  channelListQueryOptions,
  channelQueryOptions,
} from "@/lib/channels/queries";
import { onComputerActivity } from "@/lib/copilot/computer-activity";
import { tNow, useT } from "@/lib/i18n";

const chatSearchSchema = z.object({
  settings: z.boolean().optional(),
  /** Opens the Bot's screen in the shared detail pane. */
  watch: z.boolean().optional(),
  /** Opens the steps of one turn in the same pane, by the turn's first step. */
  turn: z.string().optional(),
});

const EASE_OUT = [0.23, 1, 0.32, 1] as const;

const HEADING_ENTRANCE_SECONDS = 0.18;
const HEADING_ENTRANCE_OFFSET = "translateY(4px)";

/** Shared detail pane width for the live screen view. */
const SCREEN_PANEL_WIDTH = 400;

export const Route = createFileRoute("/_authed/_app/channel/$channelId")({
  validateSearch: chatSearchSchema,
  component: RouteComponent,
});

/**
 * What the Bot is looking at, and what it is doing.
 *
 * Two surfaces, stacked rather than tabbed. The screen was the only window into a Bot's computer,
 * so a Bot that spent two minutes in a terminal showed a blank browser and nothing else: the honest
 * answer to "what is it doing" was "something, on a machine holding your logins". The activity —
 * the shell and the workspace — sits below the screen, so watching one never costs the other and
 * nothing about what the Bot is doing hides behind a tab nobody clicked.
 */
function ComputerViewPanel({
  agentId,
  threadId,
  name,
}: {
  agentId: string;
  threadId: string;
  name?: string;
}) {
  const t = useT();
  return (
    <div className="mt-4 px-4">
      <div className="p-4">
        <ComputerView active computerId={agentId} name={name} />

        <div className="mt-10">
          <h3 className="mb-2 font-medium text-sm">{t("Activity")}</h3>
          <ActivityLog threadId={threadId} />
        </div>
      </div>
    </div>
  );
}

/**
 * The steps of one turn, opened from its line in the chat: the Activity list, cut to that turn. It is
 * read from the conversation; no screen is asked for and no tool is called.
 */
function TurnStepsPanel({
  threadId,
  turn,
  onShowAll,
}: {
  threadId: string;
  turn: string;
  onShowAll: () => void;
}) {
  const t = useT();
  const pane = useRef<HTMLElement>(null);
  /*
   * Opened from its line, so the reader follows it here. A page opened with the pane already in its
   * address leaves the caret where it is.
   */
  useEffect(() => {
    const line = document.activeElement?.getAttribute("data-turn");
    if (line === turn) pane.current?.focus({ preventScroll: true });
  }, [turn]);

  return (
    <section
      aria-label={t("Activity in this answer")}
      className="px-6 pb-6 outline-none"
      ref={pane}
      tabIndex={-1}
    >
      <p className="mb-2 text-muted-foreground text-xs">
        {t("What was done for this answer, from the first step to the last.")}
      </p>
      <ActivityLog threadId={threadId} turn={turn} />
      <Button className="mt-4" onClick={onShowAll} size="sm" variant="outline">
        <IconDeviceDesktop className="size-4" />
        {t("Screen and all activity")}
      </Button>
    </section>
  );
}

function RouteComponent() {
  const t = useT();
  const { channelId } = Route.useParams();
  const { settings, watch, turn } = Route.useSearch();
  const channel = useQuery(channelQueryOptions(channelId));
  const navigate = Route.useNavigate();
  const isSettingsOpen = settings === true;
  const prefersReducedMotion = useReducedMotion();
  const isWatching = watch === true;
  /**
   * The digital employee the conversation runs on: the only one in a one-to-one channel, and in the
   * team channel the lead, which the server lists first. The lead answers the person and brings the
   * others in, so its screen is the one to watch and its profile the one the settings button opens.
   */
  const agentId = channel.data?.agentIds[0];
  /** Only polled while the screen is closed; the screen panel polls control itself. */
  const needsYou = useNeedsYou(agentId, !isWatching);

  const queryClient = useQueryClient();
  const markRead = useMutation(markChannelReadMutationOptions(queryClient));
  /*
   * This channel's roster summary, read out of the same infinite query the sidebar renders.
   * The detail query deliberately knows nothing about activity; the roster is where the socket
   * keeps lastMessageAt live, so it is the one honest source for "has something new been said".
   */
  const roster = useInfiniteQuery(channelListQueryOptions());
  const summary = roster.data?.find((row) => row.id === channelId);

  /*
   * Opening the channel marks it read; the Bot replying while it is open marks it read again.
   * One effect covers both: the dep changes on navigation and on every activity patch, and the
   * unseen check keeps it from writing a row per render. No dependency on the mutation object —
   * its identity changes per render and the effect must not re-fire for that.
   *
   * Keyed on primitives, deliberately. The optimistic mark-read patch changes the summary OBJECT's
   * identity without changing these values, so an object dep would re-fire the effect on its own
   * write — and when lastMessageAt sits ahead of this browser's clock (another device wrote it),
   * that re-fire loops into a PUT per render. Primitives hold still under the patch: one PUT.
   */
  const unseen = summary !== undefined && hasUnseenActivity(summary);
  const markReadMutate = markRead.mutate;
  useEffect(() => {
    if (unseen) {
      markReadMutate(channelId);
    }
  }, [channelId, unseen, markReadMutate]);

  /*
   * Needs-you prompts auto-open the screen panel, because the prompt with the reason on it — the
   * amber "the assistant needs you" row, and the masked field for a credential — is drawn on the
   * screen card in that panel. Nothing about a stuck Bot is actionable until this pane is open.
   */
  useEffect(() => {
    if (!needsYou) return;
    show("watch");
  });

  // Browser activity may auto-open the screen once per run unless this run was dismissed.
  const dismissedEpoch = useRef<number | null>(null);
  const runEpoch = useRef<number | null>(null);
  useEffect(() => {
    if (!agentId) return;
    return onComputerActivity((activity) => {
      if (activity.botId !== agentId) return;
      runEpoch.current = activity.epoch;
      if (dismissedEpoch.current === activity.epoch) return;
      navigate({
        search: (previous) =>
          previous.watch === true ||
          previous.settings === true ||
          previous.turn !== undefined
            ? previous
            : { ...previous, settings: undefined, watch: true },
      });
    });
  }, [agentId, navigate]);

  // Settings, the screen and a turn's steps share one pane; opening one clears the others' flags.
  const show = (next: "settings" | "watch" | { turn: string } | null) => {
    // Dismissal applies only to the current browser-activity run.
    if (next !== "watch" && (isWatching || turn !== undefined))
      dismissedEpoch.current = runEpoch.current;
    return navigate({
      search: (previous) => ({
        ...previous,
        settings: next === "settings" ? true : undefined,
        watch: next === "watch" ? true : undefined,
        turn: next !== null && typeof next === "object" ? next.turn : undefined,
      }),
    });
  };

  const close = () => {
    const opener = turn;
    void show(null);
    if (opener === undefined) return;
    // Back to the line it was opened from, for whoever reads with a keyboard or a screen reader.
    document
      .querySelector<HTMLElement>(`[data-turn="${CSS.escape(opener)}"]`)
      ?.focus({ preventScroll: true });
  };

  return (
    <DetailPanel
      onClose={close}
      open={
        (isSettingsOpen || isWatching || turn !== undefined) &&
        agentId !== undefined
      }
      detailWidth={isWatching ? SCREEN_PANEL_WIDTH : undefined}
      {...(turn !== undefined && !isWatching && !isSettingsOpen
        ? {
            title: (
              <span className="px-4 font-medium text-sm">{t("Activity")}</span>
            ),
          }
        : {})}
      detail={
        agentId === undefined ? null : isWatching ? (
          // Manual watch remains active even when there is no current browser action.
          <ComputerViewPanel
            agentId={agentId}
            name={channel.data?.name}
            threadId={channel.data?.threadId ?? ""}
          />
        ) : turn !== undefined && !isSettingsOpen ? (
          <TurnStepsPanel
            onShowAll={() => show("watch")}
            threadId={channel.data?.threadId ?? ""}
            turn={turn}
          />
        ) : (
          <AgentProfile agentId={agentId} />
        )
      }
    >
      <div className="flex flex-col">
        <div className="h-12 border-b border-border sticky top-0 flex flex-row items-center justify-between px-3 gap-2">
          {/* Keyed on the displayed name so cold channel loads animate the resolved name, not the id. */}
          <div className="flex min-w-0 items-center gap-1.5">
            <SidebarToggle />
            <motion.div
              animate={{ opacity: 1 }}
              className="shrink-0"
              initial={{ opacity: 0 }}
              key={`avatar:${channel.data?.name ?? channelId}`}
              transition={{
                duration: HEADING_ENTRANCE_SECONDS,
                ease: EASE_OUT,
              }}
            >
              <ChannelAvatar
                participantIds={channel.data?.agentIds ?? []}
                size={22}
              />
            </motion.div>
            <motion.span
              animate={
                prefersReducedMotion
                  ? { opacity: 1 }
                  : { opacity: 1, transform: "translateY(0px)" }
              }
              className="min-w-0 text-sm tracking-tight truncate"
              initial={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, transform: HEADING_ENTRANCE_OFFSET }
              }
              key={`name:${channel.data?.name ?? channelId}`}
              transition={{
                duration: HEADING_ENTRANCE_SECONDS,
                ease: EASE_OUT,
              }}
            >
              {channel.data?.name ?? tNow("Channel")}
            </motion.span>
          </div>
          <div className="flex flex-row gap-1.5">
            <Button
              aria-label={
                needsYou
                  ? t(
                      "This digital employee is waiting for you. Open its screen",
                    )
                  : t("Watch this digital employee's screen")
              }
              aria-pressed={isWatching}
              className={`relative ${isWatching ? "bg-foreground/5" : ""}`}
              disabled={agentId === undefined}
              onClick={() => show(isWatching ? null : "watch")}
              variant="ghost"
              size="icon"
            >
              <IconDeviceDesktop className="size-4.5" />
              {/* Mirrors needs-you state outside the hidden screen pane. */}
              {needsYou ? (
                <span className="absolute right-1 top-1 size-2 rounded-full bg-amber-500" />
              ) : null}
            </Button>
            <Button
              aria-label={t("Channel digital employee")}
              aria-pressed={isSettingsOpen}
              className={isSettingsOpen ? "bg-foreground/5" : undefined}
              disabled={agentId === undefined}
              onClick={() => show(isSettingsOpen ? null : "settings")}
              variant="ghost"
              size="icon"
            >
              <IconSettings className="size-4.5" />
            </Button>
          </div>
        </div>
      </div>
      <ChannelBody
        channel={channel.data}
        isPending={channel.isPending}
        hasError={Boolean(channel.error)}
        steps={{
          open: turn,
          onOpen: (chosen) =>
            // While the employee waits at its screen, that is what the line has to open.
            void show(
              needsYou ? "watch" : chosen === turn ? null : { turn: chosen },
            ),
        }}
      />
    </DetailPanel>
  );
}

/**
 * A channel runs on one digital employee: its only one, or in the team channel the lead.
 *
 * A thread has exactly one agent speaking in it, so in the team channel the lead is who answers. It
 * brings the others in with `team_ask`, and what they say comes back into this conversation in the
 * lead's voice with their name on it. Naming a colleague with `@` is how the person asks for that one.
 */
function ChannelBody({
  channel,
  isPending,
  hasError,
  steps,
}: {
  channel: AgentChannel | undefined;
  isPending: boolean;
  hasError: boolean;
  /** Which turn's steps are in the pane, and how the chat opens them there. */
  steps: { open: string | undefined; onOpen: (turn: string) => void };
}) {
  const t = useT();
  // Nothing while the channel loads: a placeholder inside a local round-trip is a flicker.
  if (isPending) return null;
  if (hasError || !channel) {
    return (
      <p className="p-8 text-sm text-destructive" role="alert">
        {t("Could not load this channel.")}
      </p>
    );
  }

  const runtimeAgentId = channel.agentIds[0];
  if (!runtimeAgentId) {
    return (
      <p className="p-8 text-sm text-destructive" role="alert">
        {t("This channel has no digital employee left in it.")}
      </p>
    );
  }

  // Remount on channel changes so CopilotKit agent/thread state cannot leak between channels.
  return (
    <ChannelChat
      channel={channel}
      key={channel.id}
      runtimeAgentId={runtimeAgentId}
      steps={steps}
    />
  );
}
