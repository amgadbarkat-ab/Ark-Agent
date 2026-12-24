import { useRenderTool } from "@copilotkit/react-core/v2";
import { z } from "zod";
import { PUT_TO } from "@/lib/copilot/markers";
import { useT } from "@/lib/i18n";
import { saidItWentAhead } from "@/lib/plugins/tool-result";

/**
 * How a Bot stopping to ask a person reads in the transcript.
 *
 * RENDER ONLY, for the same reason as the handoff beside it: `ask_person` runs on the server, where
 * the route and the audit row are. What this adds is that the choice is legible. A Bot which decided
 * it could not settle something on its own, and said so rather than guessing, has done the right
 * thing; drawn as a raw `ask_person` call with its arguments as JSON it reads as a malfunction.
 */
const parameters = z.object({
  question: z.string().optional(),
  why: z.string().optional(),
});

/**
 * Whether the question reached anybody.
 *
 * Decoded first, because a server-side tool's result arrives as a JSON-encoded string and a prefix
 * matched against the raw value never matches: that mistake drew every successful handoff as
 * Blocked. A route that could not reach a person is the case worth drawing differently, because the
 * Bot has stopped and nobody has been asked.
 */
function reached(result: unknown): boolean {
  return saidItWentAhead(result, PUT_TO);
}

export function EscalationTool() {
  useRenderTool({
    name: "ask_person",
    parameters,
    render: ({ parameters: given, result, status }) => (
      <AskedCard
        asked={given}
        // Nobody was asked, and the employee has stopped: worth telling apart from a question.
        reachedNobody={
          (status === "complete" || result !== undefined) && !reached(result)
        }
      />
    ),
  });

  return null;
}

/**
 * The question, in a box of its own and in full: it is for a person to answer, so nothing of it waits
 * behind a press.
 */
export function AskedCard({
  asked,
  reachedNobody,
}: {
  asked: { question?: string; why?: string } | undefined;
  reachedNobody: boolean;
}) {
  const t = useT();
  return (
    <div
      className={`wrap-anywhere space-y-1 rounded-xl border bg-card px-4 py-3 text-card-foreground text-sm ${
        reachedNobody ? "border-destructive/40" : "border-border"
      }`}
    >
      <p
        className={`font-medium text-xs ${
          reachedNobody ? "text-destructive" : "text-muted-foreground"
        }`}
      >
        {reachedNobody ? t("This question reached nobody") : t("Asked you")}
      </p>
      {asked?.question ? <p>{asked.question}</p> : null}
      {/*
       * Why it stopped, which is the half a person is owed. "I need a decision only you can
       * make" and "I could not find the answer" look the same from the outside and are not.
       */}
      {asked?.why ? <p className="text-muted-foreground">{asked.why}</p> : null}
    </div>
  );
}
