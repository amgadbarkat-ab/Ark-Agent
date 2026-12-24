import {
  IconAlertTriangle,
  IconCheck,
  IconChevronRight,
} from "@tabler/icons-react";
import { memo } from "react";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { TurnRow } from "./turn-steps";

/** What became of a turn's steps, in words. Only what went wrong, or waits, is named one by one. */
export function useTurnWords(row: Omit<TurnRow, "kind" | "id" | "turn">) {
  const t = useT();
  const { steps: count, blocked, failed, stopped, held } = row;
  const problems = [
    blocked === 0
      ? null
      : blocked === 1
        ? t("1 step was blocked")
        : t("{count} steps were blocked", { count: blocked }),
    failed === 0
      ? null
      : failed === 1
        ? t("1 step did not work")
        : t("{count} steps did not work", { count: failed }),
    stopped === 0
      ? null
      : stopped === 1
        ? t("1 step did not finish")
        : t("{count} steps did not finish", { count: stopped }),
  ].filter((text) => text !== null);
  const waits =
    held === 0
      ? null
      : held === 1
        ? t("1 step was held for approval")
        : t("{count} steps were held for approval", { count: held });
  const steps = count === 1 ? t("1 step") : t("{count} steps", { count });
  // "1 step · 1 step was blocked" says the same step twice.
  const allNamed = blocked + failed + stopped + held === count;
  const lead = {
    working: t("Working…"),
    waiting: t("Waiting for you"),
    done: t("Done · {steps}", { steps }),
    ended: allNamed ? null : steps,
  }[row.state];
  return { lead, problems, waits };
}

/**
 * The one line a turn's work leaves in the chat: "Working…" while it goes on, then "Done · 4 steps".
 * It opens those steps in the Activity panel. It says Done only when every step worked and an answer
 * followed; a step that was blocked, failed or did not finish is named here, in words.
 *
 * Not a box: it is a note under the messages, not one of them. Its height is the same in every state,
 * so nothing moves when the work is over.
 */
export const TurnLine = memo(function TurnLine({
  turn,
  open,
  live,
  onOpen,
  ...row
}: Omit<TurnRow, "kind" | "id"> & {
  /** Its steps are in the panel now. */
  open: boolean;
  /** The last turn: what becomes of it is read out as it happens. */
  live: boolean;
  onOpen?: (turn: string) => void;
}) {
  const t = useT();
  const { lead, problems, waits } = useTurnWords(row);
  const working = row.state === "working";
  const words = (
    <>
      {problems.length > 0 ? (
        <IconAlertTriangle
          aria-hidden
          className="size-3.5 shrink-0 text-destructive"
        />
      ) : row.state === "done" ? (
        <IconCheck aria-hidden className="size-3.5 shrink-0 text-success" />
      ) : null}
      <span className="min-w-0">
        {lead ? (
          <span className={working ? "tool-line-running" : undefined}>
            {lead}
          </span>
        ) : null}
        {problems.map((problem, index) => (
          <span key={problem}>
            {lead || index > 0 ? " · " : null}
            <span className="text-destructive">{problem}</span>
          </span>
        ))}
        {waits ? (
          <span>
            {lead || problems.length > 0 ? " · " : null}
            <span className="text-foreground">{waits}</span>
          </span>
        ) : null}
      </span>
    </>
  );
  const look =
    "inline-flex min-h-8 max-w-full items-center gap-1.5 text-left text-muted-foreground text-sm";

  return (
    <div {...(live ? { role: "status" } : {})}>
      {onOpen ? (
        <button
          aria-expanded={open}
          className={cn(
            look,
            "-mx-2 rounded-md px-2 outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-muted",
          )}
          data-turn={turn}
          onClick={() => onOpen(turn)}
          type="button"
        >
          {words}
          <IconChevronRight aria-hidden className="size-3.5 shrink-0" />
          <span className="sr-only">{t("Show what was done")}</span>
        </button>
      ) : (
        <p className={look}>{words}</p>
      )}
    </div>
  );
});
