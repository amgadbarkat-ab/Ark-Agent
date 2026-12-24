import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { PageSection } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item";
import { decideApprovalMutationOptions } from "@/lib/approvals/mutations";
import {
  type ApprovalRecord,
  approvalsQueryOptions,
} from "@/lib/approvals/queries";
import { type MessageKey, sentenceNow, useT } from "@/lib/i18n";
import { relativeTime } from "@/lib/relative-time";
import { queryClient } from "@/query-client";
import { withoutOutsideNote } from "../../../../shared/outside-text";

const STATUS_WORDS: Record<ApprovalRecord["status"], MessageKey> = {
  pending: "requests.waiting",
  approved: "requests.approved",
  rejected: "requests.declined",
  expired: "requests.expired",
  failed: "requests.failed",
};

/** What kind of thing is waiting, in the words a person scans the list by. */
function kindWords(kind: string): MessageKey {
  if (kind === "tool.call") return "requests.kind.tool";
  if (kind === "computer.action") return "requests.kind.computer";
  if (kind === "chat.card") return "requests.kind.card";
  return "requests.kind.colleague";
}

/**
 * Everything that is waiting for the person, in one place, and the two answers.
 *
 * A lead's request to change a colleague's work, a tool call or browser action held for approval,
 * and an approval card raised in a conversation all arrive here, so the list never says "Nothing is
 * waiting for you" while a card waits in a chat (desk #69). Each says who asked and what will
 * happen, with the exact arguments where there are some. Nothing runs until Approve is pressed, and
 * a request nobody answers lapses on its own, so an unread list never does anything.
 */
export function ApprovalsList() {
  const t = useT();
  const [showAll, setShowAll] = useState(false);
  const approvals = useQuery(
    approvalsQueryOptions(showAll ? "all" : "pending"),
  );
  const decide = useMutation(decideApprovalMutationOptions(queryClient));
  const rows = approvals.data?.approvals ?? [];

  return (
    <PageSection>
      {decide.error ? (
        <p className="mb-2 text-destructive text-sm" role="alert">
          {decide.error.message}
        </p>
      ) : null}

      {approvals.isPending ? null : approvals.error ? (
        <p className="mt-4 text-destructive text-sm" role="alert">
          {t("Your requests could not be loaded.")}
        </p>
      ) : rows.length === 0 ? (
        <Empty className="h-[180px] border border-dashed">
          <EmptyHeader>
            <EmptyTitle className="text-muted-foreground">
              {t("requests.nothing")}
            </EmptyTitle>
            <EmptyDescription>
              {t(
                "When a digital employee needs your approval — to send, pay, delete or change something, or to change a colleague's work — it asks here first.",
              )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul aria-label={t("Requests")} className="flex flex-col gap-2">
          {rows.map((row) => (
            <li key={row.id}>
              <ApprovalItem
                deciding={decide.isPending}
                onDecide={(decision) => decide.mutate({ id: row.id, decision })}
                row={row}
              />
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3">
        <Button
          onClick={() => setShowAll((value) => !value)}
          size="sm"
          variant="ghost"
        >
          {showAll ? t("requests.onlyWaiting") : t("requests.earlier")}
        </Button>
      </div>
    </PageSection>
  );
}

/**
 * One request and its two answers, as the list shows it and as a conversation shows the ones asked
 * in it. `linkToConversation` is off where the conversation is the page already.
 */
export function ApprovalItem({
  row,
  deciding,
  onDecide,
  linkToConversation = true,
}: {
  row: ApprovalRecord;
  deciding: boolean;
  onDecide: (decision: "approve" | "reject") => void;
  linkToConversation?: boolean;
}) {
  const t = useT();
  return (
    <Item variant="muted">
      <ItemContent>
        <ItemTitle>
          {row.requestedBy.name ?? t("A digital employee")}
          {row.target?.name
            ? ` · ${t("requests.for", { name: row.target.name })}`
            : ""}
        </ItemTitle>
        <ItemDescription className="text-xs">
          {t(kindWords(row.kind))}
        </ItemDescription>
        <ItemDescription className="line-clamp-none whitespace-pre-wrap">
          {sentenceNow(row.summary)}
        </ItemDescription>
        {row.details?.length ? (
          // On a phone each label sits above its value: side by side, a 9rem label column leaves
          // an email body a few words wide.
          <dl className="mt-1 grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(0,9rem)_1fr]">
            {row.details.map((detail, index) => (
              <div
                className="contents"
                key={`${detail.label}-${index.toString()}`}
              >
                <dt className="truncate text-muted-foreground">
                  {sentenceNow(detail.label)}
                </dt>
                <dd className="min-w-0 whitespace-pre-wrap break-words font-mono text-xs leading-5">
                  {detail.value}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
        <ItemDescription className="text-xs">
          {t(STATUS_WORDS[row.status])}
          {row.status === "pending"
            ? ` · ${t("requests.asked")} ${relativeTime(row.createdAt)}`
            : row.decidedAt
              ? ` · ${relativeTime(row.decidedAt)}`
              : ""}
          {row.result && row.status !== "pending"
            ? ` · ${withoutOutsideNote(row.result)}`
            : ""}
          {linkToConversation && row.channelId ? (
            <>
              {" · "}
              <Link
                className="underline underline-offset-2"
                params={{ channelId: row.channelId }}
                to="/channel/$channelId"
              >
                {t("requests.open")}
              </Link>
            </>
          ) : null}
        </ItemDescription>
      </ItemContent>
      {row.status === "pending" ? (
        /*
         * On a phone the two answers take their own full-width row under the request, at a size a
         * thumb can hit (44px, Apple's minimum), instead of squeezing the request into a column
         * beside them.
         */
        <ItemActions className="max-sm:w-full">
          <Button
            className="max-sm:h-11 max-sm:flex-1"
            disabled={deciding}
            onClick={() => onDecide("reject")}
            size="sm"
            variant="ghost"
          >
            {t("requests.decline")}
          </Button>
          <Button
            className="max-sm:h-11 max-sm:flex-1"
            disabled={deciding}
            onClick={() => onDecide("approve")}
            size="sm"
          >
            {t("requests.approve")}
          </Button>
        </ItemActions>
      ) : null}
    </Item>
  );
}
