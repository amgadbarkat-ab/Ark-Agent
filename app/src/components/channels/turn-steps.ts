import { HANDED_OVER } from "@/lib/copilot/markers";
import { UNANSWERED_CALL } from "@/lib/copilot/repair-history";
import { asText, REFUSAL_MARKER } from "@/lib/plugins/tool-result";
import { withoutOutsideNote } from "../../../../shared/outside-text";
import type { VisibleChatItem } from "./chat-messages";

/**
 * What a conversation shows, and what it keeps in Activity.
 *
 * The chat holds what people and employees said, and what an employee draws for a person: a chart, a
 * question, a card with buttons. A STEP is everything else an employee did: a command, a page, a call
 * to a connected service. Steps leave the chat; one line per turn stands for them and opens them.
 *
 * Everything here is worked out from the messages alone, so it is the same after a reload and for
 * every engine, and looking at it calls nothing.
 */
export type StepItem = Extract<VisibleChatItem, { kind: "tool" }>;

export type StepState =
  | "running"
  | "done"
  /** In front of a person to approve; it has not happened. */
  | "held"
  /** A rule or a boundary said no. */
  | "blocked"
  | "failed"
  /** It ended without an answer of its own: stopped, cut off or run out of time. */
  | "stopped";

export type TurnRow = {
  kind: "turn";
  id: string;
  /** The turn's name in the address of the page: its first step, which never changes. */
  turn: string;
  state: "working" | "waiting" | "done" | "ended";
  steps: number;
  blocked: number;
  failed: number;
  stopped: number;
  held: number;
};

/** The part of a call that is for the person: a connected service's results, or its own interface. */
export type ExtraRow = { kind: "extra"; id: string; step: StepItem };

export type TranscriptRow = VisibleChatItem | TurnRow | ExtraRow;

const NOTHING_DRAWN: ReadonlySet<string> = new Set();

/** Work an employee does, also where another screen has a drawing for it. */
const isWork = (name: string) =>
  name.startsWith("computer_") ||
  name === "message_bot" ||
  name === "team_ask" ||
  name === "report_refusal";

/** Calls that wait for a person: a card to answer, or something to do at the employee's own screen. */
const WAITS_FOR_A_PERSON = new Set([
  "askApproval",
  "askChoice",
  "askForm",
  "computer_request_secret",
  "computer_request_help",
]);

function isStep(
  item: VisibleChatItem,
  drawnTools: ReadonlySet<string>,
): item is StepItem {
  if (item.kind !== "tool") return false;
  const { name } = item.toolCall.function;
  return isWork(name) || !drawnTools.has(name);
}

/** What came back, as the text a person can read: the wrapping and the note to the model are left out. */
export function answerOf(step: StepItem): string | undefined {
  return step.result === undefined
    ? undefined
    : withoutOutsideNote(asText(step.result));
}

export function objectOf(value: string | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value ?? "");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** Where a step led was a private address, and it was not opened. */
export const ledToPrivateAddress = (result: Record<string, unknown>) =>
  typeof result.blocked === "string" ||
  (typeof result.reason === "string" &&
    result.reason.startsWith("blocked: private network address"));

/** How the server starts its answer when a call waits for a person's yes, and when it could not be made. */
const HELD = [
  "Waiting for approval.",
  "Asked the person.",
  "Asked your owner.",
];
const NOT_MADE = [
  "Error:",
  "The vendor reported an error",
  "That tool could not be called",
  "This tool has now given the same error",
  "That could not be recorded",
  "That host operation could not be completed",
];
/** A command's end, as words: everything but 0 is a failure. */
const ENDED_BADLY =
  /^(?:The command exited with|exit (?:status|code)) (?!0\b)-?\d/;

/**
 * What became of each answered call, so that a long conversation is not read again for every word of
 * an answer that is still being written.
 */
const settled = new Map<string, { result: string; state: StepState }>();

/** What became of a step. `active` is whether its turn is still going on. */
export function stepState(step: StepItem, active: boolean): StepState {
  if (step.result === undefined) return active ? "running" : "stopped";
  const known = settled.get(step.id);
  if (known?.result === step.result) return known.state;
  const state = stateOf(step.toolCall.function.name, answerOf(step) ?? "");
  settled.set(step.id, { result: step.result, state });
  return state;
}

function stateOf(name: string, answer: string): StepState {
  if (answer.startsWith(UNANSWERED_CALL)) return "stopped";
  if (answer.startsWith(REFUSAL_MARKER)) return "blocked";
  if (HELD.some((opening) => answer.startsWith(opening))) return "held";
  if (NOT_MADE.some((opening) => answer.startsWith(opening))) return "failed";
  if (ENDED_BADLY.test(answer)) return "failed";

  if (name === "message_bot" || name === "team_ask") {
    return answer.startsWith(HANDED_OVER) ? "done" : "blocked";
  }

  const result = objectOf(answer);
  if (result.refused === true || ledToPrivateAddress(result)) return "blocked";
  if (result.held === true) return "held";
  if (result.stopped === true || result.timedOut === true) return "stopped";
  if (result.ok === false || result.isError === true) return "failed";
  // A connected service that says itself that it did not work.
  if (result.success === false || result.error) return "failed";
  if (typeof result.exitCode === "number" && result.exitCode !== 0) {
    return "failed";
  }
  return "done";
}

/** The conversation cut into turns: each begins with what somebody sent. */
function turnsOf(items: readonly VisibleChatItem[]): VisibleChatItem[][] {
  const turns: VisibleChatItem[][] = [];
  for (const item of items) {
    const sent =
      item.kind === "attachments" ||
      (item.kind === "text" && item.role === "user");
    const last = turns.at(-1);
    if (sent || !last) turns.push([item]);
    else last.push(item);
  }
  return turns;
}

function turnRow(
  steps: readonly StepItem[],
  turn: string,
  {
    active,
    waiting,
    answered,
  }: { active: boolean; waiting: boolean; answered: boolean },
): TurnRow {
  const states = steps.map((step) => stepState(step, active));
  const count = (state: StepState) =>
    states.filter((each) => each === state).length;
  const counts = {
    steps: steps.length,
    blocked: count("blocked"),
    failed: count("failed"),
    stopped: count("stopped"),
    held: count("held"),
  };
  const allWorked = count("done") === steps.length;
  return {
    kind: "turn",
    id: `turn:${turn}`,
    turn,
    state: active
      ? waiting
        ? "waiting"
        : "working"
      : answered && allWorked
        ? "done"
        : "ended",
    ...counts,
  };
}

/**
 * The rows of the chat, in order. A turn with steps ends with its line, under the answer, and keeps it
 * there from the first step on, so nothing moves when the work is over.
 */
export function transcriptRows(
  items: readonly VisibleChatItem[],
  {
    active,
    cutShort = false,
    drawnTools = NOTHING_DRAWN,
  }: {
    /** The last turn is still going on. */
    active: boolean;
    /** The last turn ended with a reason, or a person stopped it. */
    cutShort?: boolean;
    /** Names of the tools whose drawing belongs in the chat. */
    drawnTools?: ReadonlySet<string>;
  },
): TranscriptRow[] {
  const turns = turnsOf(items);
  return turns.flatMap((turn, index): TranscriptRow[] => {
    const isLast = index === turns.length - 1;
    const rows: TranscriptRow[] = [];
    const steps: StepItem[] = [];
    let answered = false;
    for (const item of turn) {
      if (!isStep(item, drawnTools)) {
        rows.push(item);
        answered = true;
        continue;
      }
      steps.push(item);
      answered = false;
      if (item.toolCall.function.name.startsWith("mcp__")) {
        rows.push({ kind: "extra", id: item.id, step: item });
      }
    }
    const first = steps[0];
    if (first) {
      rows.push(
        turnRow(steps, first.id, {
          active: isLast && active,
          waiting: turn.some(
            (item) =>
              item.kind === "tool" &&
              item.result === undefined &&
              WAITS_FOR_A_PERSON.has(item.toolCall.function.name),
          ),
          answered: answered && !(isLast && cutShort),
        }),
      );
    }
    return rows;
  });
}

/** The steps of a conversation, turn by turn. A turn is named after its first step. */
export function stepsByTurn(
  items: readonly VisibleChatItem[],
  drawnTools: ReadonlySet<string> = NOTHING_DRAWN,
): StepItem[][] {
  return turnsOf(items).map((turn) =>
    turn.filter((item): item is StepItem => isStep(item, drawnTools)),
  );
}
