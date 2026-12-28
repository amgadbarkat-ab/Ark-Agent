import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { tNow } from "@/lib/i18n";
import { markSupportSeenMutationOptions } from "@/lib/support/mutations";
import { supportKeys, supportNewsQueryOptions } from "@/lib/support/queries";
import { queryClient } from "@/query-client";

/** How many answers are not read: beside what leads to them, and nothing at all when there are none. */
export function SupportNewsMark({
  className = "",
  of = "all",
}: {
  className?: string;
  of?: "all" | "chat";
}) {
  const { data: news } = useQuery(supportNewsQueryOptions());
  const count =
    (of === "all" ? (news?.cases.length ?? 0) : 0) + (news?.chat ? 1 : 0);
  if (count === 0) return null;
  const label =
    count === 1
      ? tNow("1 new answer from BlackArk")
      : tNow("{count} new answers from BlackArk", { count });
  return (
    <span
      className={`rounded-full bg-brand px-1.5 py-px font-medium text-[10px] text-brand-foreground tabular-nums ${className}`}
      title={label}
    >
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/**
 * The answers to one request, or of the chat, the newest from `shown`: marked as read once they are on
 * screen. True if one of them is new, and still while this page stays open, so the person sees which.
 */
export function useAnswersShown(
  thing: number | "chat" | null,
  shown: string | undefined,
  onScreen = true,
): boolean {
  const { data: news } = useQuery(supportNewsQueryOptions());
  const { mutate } = useMutation(markSupportSeenMutationOptions(queryClient));
  const [wasNew, setWasNew] = useState(false);
  const marked = useRef<string | null>(null);
  const at = news?.cases.find((one) => one.case === thing)?.at;
  const older =
    !shown || (at !== undefined && Date.parse(shown) < Date.parse(at));
  // The chat's answers come here first, so they are marked before anything else calls them new.
  const read = onScreen && !older && (thing === "chat" || at !== undefined);
  useEffect(() => {
    if (!read || thing === null || !shown || marked.current === shown) return;
    marked.current = shown;
    setWasNew(true);
    mutate({ case: thing, at: shown });
  }, [read, shown, thing, mutate]);
  // The page shows less than what came: read the replies again.
  const behind = older ? at : undefined;
  useEffect(() => {
    if (behind)
      void queryClient.invalidateQueries({ queryKey: supportKeys.replies });
  }, [behind]);
  return wasNew || at !== undefined;
}
