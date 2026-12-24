import type { VisibleChatItem } from "@/components/channels/chat-messages";
import {
  answerOf,
  ledToPrivateAddress,
  objectOf,
  type StepState,
} from "@/components/channels/turn-steps";
import { outputOf, type ToolOutcome } from "@/lib/copilot/computer-tools";
import { sentenceNow, tNow, type useT } from "@/lib/i18n";
import { humanise, readToolName } from "@/lib/plugins/tool-name";
import { REFUSAL_MARKER } from "@/lib/plugins/tool-result";

type Step = Extract<VisibleChatItem, { kind: "tool" }>;
type Translate = ReturnType<typeof useT>;

/** One step as the Activity list writes it. */
export type StepView = {
  icon: "command" | "file" | "folder" | "page" | "colleague" | "tool";
  /** What was done, when it was; otherwise what became of it. */
  word: string;
  /** What it was meant to do, beside the word that says it did not happen. */
  meant?: string;
  /** What it acted on: the command, the path, the page. */
  subject?: string;
  /** Drawn as it was typed, every character of it. */
  code?: boolean;
  /** Only an http or https page. */
  href?: string;
  /** Why it did not happen. */
  reason?: string;
  /** Short lines under it: how much was written, or what bounded the work a colleague was asked for. */
  notes?: string[];
  /** What a command or a file printed. */
  printed?: {
    output: string;
    exitCode?: number;
    truncated: boolean;
    timedOut: boolean;
  };
  /** What a connected service answered, as it wrote it. */
  answer?: string;
};

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

/** The page a step names, when it is one a person may open. */
function pageOf(value: unknown): URL | undefined {
  try {
    const url = new URL(String(value ?? ""));
    return url.protocol === "https:" || url.protocol === "http:"
      ? url
      : undefined;
  } catch {
    // Half an address, while it is still being written.
    return undefined;
  }
}

/** The catalogue's own servers by name, so a step names the product, not its key. */
const SERVER_NAMES: Record<string, string> = {
  "google-gmail": "Gmail",
  "google-drive": "Google Drive",
  "microsoft-365": "Microsoft 365",
  notion: "Notion",
};

type What = Pick<
  StepView,
  "icon" | "subject" | "code" | "href" | "notes" | "answer"
> & {
  /** The word for a step that happened. */
  did: string;
  /** The same, for one that did not. Left out where the subject says it alone. */
  toDo?: string;
  /** It prints something worth reading in full. */
  prints?: boolean;
};

function whatOf(
  step: Step,
  args: Record<string, unknown>,
  result: Record<string, unknown>,
  t: Translate,
): What {
  const { name } = step.toolCall.function;
  // A file or a command in a folder of this computer is the same step as on the employee's own.
  switch (name.replace(/^host_/, "computer_")) {
    case "computer_run_command":
      return {
        icon: "command",
        did: t("Ran"),
        subject: text(args.command),
        code: true,
        prints: true,
      };
    case "computer_read_file":
      return {
        icon: "file",
        did: t("Read"),
        subject: text(args.path),
        code: true,
        prints: true,
      };
    case "computer_write_file":
      // Which file, and how much. Never what was written in it.
      return {
        icon: "file",
        did: args.append === true ? t("Added to file") : t("Saved"),
        subject: text(args.path),
        code: true,
      };
    case "computer_list_files":
      return {
        icon: "folder",
        did: t("Listed"),
        subject: text(args.path) ?? t("the workspace"),
        code: true,
        prints: true,
      };
    case "computer_list_folders":
      return {
        icon: "folder",
        did: t("Listed"),
        subject: t("the shared folders"),
      };
    case "computer_navigate": {
      const page = pageOf(result.url ?? args.url);
      return {
        icon: "page",
        did: t("Opened page"),
        toDo: t("Open page"),
        subject: text(result.title) ?? page?.hostname,
        href: page?.href,
      };
    }
    case "computer_read":
      return { icon: "page", did: t("Read page"), toDo: t("Look at page") };
    case "computer_snapshot":
      return {
        icon: "page",
        did: t("Inspected page"),
        toDo: t("Inspect page"),
      };
    case "computer_click":
      return {
        icon: "page",
        did: t("Clicked on page"),
        toDo: t("Click on page"),
        subject: elementOf(result),
      };
    case "computer_type":
      // The field alone. What was typed in it may be anybody's password.
      return {
        icon: "page",
        did: t("Filled in field"),
        toDo: t("Fill in field"),
        subject: elementOf(result),
      };
    case "computer_key":
      return {
        icon: "page",
        did: t("Pressed key"),
        toDo: t("Press key"),
        subject: text(args.key),
      };
    case "computer_scroll":
      return { icon: "page", did: t("Scrolled page"), toDo: t("Scroll page") };
    case "computer_request_secret":
      return {
        icon: "page",
        did: t("Asked you to fill in a field"),
        toDo: t("Ask you to fill in a field"),
        subject: text(args.label),
      };
    case "computer_request_help":
      return {
        icon: "page",
        did: t("Asked for your help on the screen"),
        toDo: t("Ask for your help on the screen"),
        subject: text(args.reason),
      };
    case "report_refusal":
      return {
        icon: "tool",
        did: t("Declined a request"),
        toDo: t("Record a declined request"),
        subject: text(args.reason),
      };
    case "message_bot":
    case "team_ask": {
      const asked = text(args.bot) ?? text(args.colleague);
      return {
        icon: "colleague",
        did: asked
          ? t("Asked {asked}", { asked })
          : t("Asked another digital employee"),
        toDo: asked
          ? t("Ask {asked}", { asked })
          : t("Ask another digital employee"),
        subject: text(args.task),
        notes: [
          text(args.constraints) &&
            tNow("Constraints: {text}", { text: String(args.constraints) }),
          text(args.expecting) &&
            tNow("Wanted back: {text}", { text: String(args.expecting) }),
        ].filter((line): line is string => Boolean(line)),
        answer: answerOf(step),
      };
    }
    default: {
      const read = readToolName(name);
      const label =
        ownName(name, t) ??
        sentenceNow(read.label === name ? humanise(name) : read.label);
      return {
        icon: "tool",
        did: label,
        toDo: label,
        subject:
          read.detail === "routines"
            ? t("Routines")
            : read.detail && (SERVER_NAMES[read.detail] ?? read.detail),
        answer: answerOf(step),
      };
    }
  }
}

/** ArkAgent's own tools that no service stands behind, in words. True before and after they ran. */
function ownName(name: string, t: Translate): string | undefined {
  switch (name) {
    case "list_skills":
      return t("List of skills");
    case "read_skill":
      return t("Details of a skill");
    case "list_skill_tools":
      return t("Tools for a skill");
    case "list_bots":
    case "team_list":
      return t("List of digital employees");
    case "read_bot":
      return t("Details of a digital employee");
    case "list_bot_skills":
      return t("Skills for a digital employee");
    case "team_report":
      return t("Report on a digital employee");
    case "team_pause_routine":
      return t("Change to a colleague's routine");
    case "team_request_change":
      return t("Request for a change");
    case "memory_remember":
      return t("Lasting memory: keep");
    case "memory_forget":
      return t("Lasting memory: delete");
    case "phone_place_call":
      return t("Phone call");
    default:
      return undefined;
  }
}

function elementOf(result: Record<string, unknown>): string | undefined {
  const element = result.element as { name?: unknown } | undefined;
  return text(element?.name);
}

/** Why a step did not happen, in the words it came back with. */
function reasonOf(
  state: StepState,
  answer: string | undefined,
  result: Record<string, unknown>,
  t: Translate,
): string | undefined {
  if (ledToPrivateAddress(result)) {
    return t("Blocked: private network address.");
  }
  const given =
    Object.keys(result).length > 0
      ? (text(result.reason) ?? text(result.error))
      : answer
          ?.replace(REFUSAL_MARKER, "")
          .replace(/^(Waiting for approval\.|Error:)/, "")
          .trim();
  if (given) return sentenceNow(given);
  if (state === "blocked") return t("A boundary refused it.");
  return state === "failed"
    ? t("This step could not be completed.")
    : undefined;
}

export function stepView(step: Step, state: StepState, t: Translate): StepView {
  const args = objectOf(step.toolCall.function.arguments);
  const answer = answerOf(step);
  const result = objectOf(answer);
  const {
    did,
    toDo,
    prints,
    answer: whole,
    ...what
  } = whatOf(step, args, result, t);

  // A command that ended with an error, or ran out of time, did run.
  const ran =
    state === "done" ||
    typeof result.exitCode === "number" ||
    result.timedOut === true;
  if (ran) {
    // An answer in a shape nobody here knows is shown as it came, never as "it printed nothing".
    const known = ["stdout", "stderr", "text", "entries", "exitCode"].some(
      (field) => field in result,
    );
    const bytes = typeof result.bytes === "number" ? result.bytes : undefined;
    return {
      ...what,
      word: did,
      ...(prints && known
        ? {
            printed: {
              output: outputOf(result as ToolOutcome),
              ...(typeof result.exitCode === "number"
                ? { exitCode: result.exitCode }
                : {}),
              truncated: result.truncated === true,
              timedOut: result.timedOut === true,
            },
          }
        : bytes !== undefined
          ? { notes: [t("{bytes} bytes", { bytes })] }
          : prints || whole
            ? { answer: whole ?? answer }
            : {}),
    };
  }

  const word = {
    running: t("In progress"),
    held: t("Held for approval"),
    blocked: t("Blocked"),
    failed: t("Did not work"),
    stopped: t("Not completed"),
    done: did,
  }[state];
  const reason =
    state === "running" || answer === undefined
      ? undefined
      : reasonOf(state, answer, result, t);
  return {
    ...what,
    word,
    ...(toDo ? { meant: toDo } : {}),
    ...(reason ? { reason } : {}),
  };
}
