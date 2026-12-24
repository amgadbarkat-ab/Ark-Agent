/**
 * What the employee did, beside the conversation it did it in.
 *
 * The chat holds the answers and one short line per turn; every step behind that line is here: the
 * command and what it printed, the page, the file, the call to a connected service. It is read from
 * the conversation's own messages, so it is complete after a reload, and showing it calls nothing.
 */
import {
  IconFile,
  IconFolder,
  IconPlug,
  IconTerminal2,
  IconUsersGroup,
  IconWorld,
} from "@tabler/icons-react";
import { memo, useMemo, useState } from "react";
import { Streamdown } from "streamdown";
import { toVisibleChatItems } from "@/components/channels/chat-messages";
import {
  type StepItem,
  type StepState,
  stepState,
  stepsByTurn,
} from "@/components/channels/turn-steps";
import { Button } from "@/components/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { tidyAnswer } from "@/lib/answer-text";
import { useConversationLog } from "@/lib/channels/conversation-log";
import { dateLocale, useT } from "@/lib/i18n";
import { markdownComponents } from "@/lib/markdown";
import { forDisplay } from "@/lib/plugins/tool-result";
import { CommandOutput } from "./command-output";
import { stepView } from "./step-view";

const ICONS = {
  command: IconTerminal2,
  file: IconFile,
  folder: IconFolder,
  page: IconWorld,
  colleague: IconUsersGroup,
  tool: IconPlug,
} as const;

/** How many of the newest steps show at first. The rest are one press away. */
const FIRST = 50;

function timeOf(at: number): string {
  return new Date(at).toLocaleTimeString(dateLocale(), {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** What a service or a colleague answered. Behind a press, and drawn only then: it can be long. */
function Answer({ text }: { text: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <details
      className="mt-1 min-w-0"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="w-fit cursor-pointer rounded-sm text-muted-foreground text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        {t("What came back")}
      </summary>
      {open ? (
        // Headings are cut down to the size of the text around them: they were written for a page.
        <div className="mt-1 max-h-64 overflow-auto text-xs [&_:is(h1,h2,h3,h4)]:font-medium [&_:is(h1,h2,h3,h4)]:text-xs">
          <Streamdown components={markdownComponents}>
            {tidyAnswer(forDisplay(text))}
          </Streamdown>
        </div>
      ) : null}
    </details>
  );
}

const Entry = memo(
  function Entry({
    at,
    state,
    step,
  }: {
    at?: number;
    state: StepState;
    step: StepItem;
  }) {
    const t = useT();
    const view = stepView(step, state, t);
    const Icon = ICONS[view.icon];
    const wrong =
      state === "blocked" || state === "failed" || state === "stopped";

    return (
      <li className="border-border/60 border-b py-2 last:border-b-0">
        <div className="flex items-baseline gap-2">
          <Icon
            aria-hidden
            className={`size-3.5 shrink-0 translate-y-0.5 ${
              wrong ? "text-destructive" : "text-muted-foreground"
            }`}
          />
          {/*
            The command wraps rather than truncating: the whole point here is to see exactly what
            ran, and a long command with its middle cut out is the one thing this list must not do.
          */}
          <div className="min-w-0 flex-1 text-xs leading-relaxed">
            <span
              className={
                wrong && !view.printed
                  ? "font-medium text-destructive"
                  : "text-muted-foreground"
              }
            >
              {view.word}
            </span>{" "}
            {view.meant ? (
              <span className="text-muted-foreground">{view.meant} </span>
            ) : null}
            {view.subject === undefined ? null : view.code ? (
              <code className="break-all font-mono">{view.subject}</code>
            ) : view.href ? (
              <a
                className="break-words underline underline-offset-2 hover:no-underline"
                href={view.href}
                rel="noopener noreferrer"
                target="_blank"
              >
                {view.subject}
              </a>
            ) : (
              <span className="break-words">{view.subject}</span>
            )}
          </div>
          {at === undefined ? null : (
            <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
              {timeOf(at)}
            </span>
          )}
        </div>

        <div className="pl-5.5">
          {view.notes?.map((line) => (
            <p className="mt-0.5 text-muted-foreground text-xs" key={line}>
              {line}
            </p>
          ))}
          {view.reason ? (
            <p
              className={`mt-1 break-words text-xs ${wrong ? "text-destructive" : "text-muted-foreground"}`}
            >
              {view.reason}
            </p>
          ) : null}
          {view.printed ? (
            <div className="mt-1 max-h-64 overflow-auto">
              <CommandOutput {...view.printed} />
            </div>
          ) : null}
          {view.answer ? <Answer text={view.answer} /> : null}
        </div>
      </li>
    );
  },
  // The messages are new objects with every word that arrives; what is drawn from them is not.
  (before, after) =>
    before.at === after.at &&
    before.state === after.state &&
    before.step.id === after.step.id &&
    before.step.result === after.step.result &&
    before.step.toolCall.function.arguments ===
      after.step.toolCall.function.arguments,
);

export function ActivityLog({
  threadId,
  turn,
}: {
  /** The conversation beside it: what the employee did in another one is not shown in this one. */
  threadId: string;
  /** One turn, by its first step. The whole conversation when it is left out, or not to be found. */
  turn?: string;
}) {
  const t = useT();
  const log = useConversationLog(threadId);
  const [all, setAll] = useState(false);
  const turns = useMemo(
    () =>
      log ? stepsByTurn(toVisibleChatItems(log.messages), log.drawnTools) : [],
    [log],
  );
  const one =
    turn === undefined
      ? undefined
      : turns.find((steps) => steps[0]?.id === turn);
  const going = new Set(log?.active ? turns.at(-1) : []);
  // One turn reads from its beginning; the whole conversation from what just happened.
  const steps = one ?? turns.flat().reverse();

  if (steps.length === 0) {
    return (
      <Empty className="h-[180px] border border-dashed">
        <EmptyHeader>
          <EmptyTitle className="text-muted-foreground">
            {t(
              "Nothing yet. What the digital employee does, and the files it reads, appear here as they happen.",
            )}
          </EmptyTitle>
        </EmptyHeader>
      </Empty>
    );
  }

  const shown = all || one ? steps : steps.slice(0, FIRST);
  return (
    <>
      <ul className="min-w-0">
        {shown.map((step) => (
          <Entry
            at={log?.answeredAt.get(step.id)}
            key={step.id}
            state={stepState(step, going.has(step))}
            step={step}
          />
        ))}
      </ul>
      {shown.length < steps.length ? (
        <Button
          className="mt-2"
          onClick={() => setAll(true)}
          size="sm"
          variant="outline"
        >
          {t("Show {count} earlier steps", {
            count: steps.length - shown.length,
          })}
        </Button>
      ) : null}
    </>
  );
}
