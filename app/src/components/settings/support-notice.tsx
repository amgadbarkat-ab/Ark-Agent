import { IconMessage, IconMessages, IconX } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { LiveChatDialog } from "@/components/settings/live-chat";
import { Button } from "@/components/ui/button";
import { tNow, useT } from "@/lib/i18n";
import { supportNewsQueryOptions } from "@/lib/support/queries";

/**
 * BlackArk answered (Amgad, 28 Dec 2026): said on whatever screen the person is, for a support case
 * and for the live chat, until they have read the answer. The words of the answer are not shown here,
 * only in Help & support and in the chat.
 */

const HELP = "/settings/help";
/** The steps before the app opens: Help & support cannot be reached from them. */
const BEFORE_THE_APP = new Set([
  "/accept-terms",
  "/onboarding",
  "/new-password",
  "/activate",
]);

export function SupportNotice() {
  const t = useT();
  const { data: news } = useQuery(supportNewsQueryOptions());
  const { pathname } = useLocation();
  // Put away by the person: that answer only, so a later one shows again.
  const [putAway, setPutAway] = useState<ReadonlySet<string>>(new Set());
  const [chatting, setChatting] = useState(false);

  const cases = (news?.cases ?? []).filter(
    (one) => !putAway.has(`${one.case} ${one.at}`),
  );
  const chat = news?.chat && !putAway.has(`chat ${news.chat.at}`);
  const away = (...keys: string[]) =>
    setPutAway((before) => new Set([...before, ...keys]));
  const [first] = cases;
  const showCases = first && pathname !== HELP && !BEFORE_THE_APP.has(pathname);
  const showChat = chat && !chatting && !BEFORE_THE_APP.has(pathname);

  return (
    <>
      <div
        className="pointer-events-none fixed top-14 right-4 z-40 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2"
        role="status"
      >
        {showCases ? (
          <NoticeCard
            action={
              <Button
                render={<Link hash={`case-${first.case}`} to={HELP} />}
                size="sm"
              >
                {t("Read the answer")}
              </Button>
            }
            detail={
              cases.length === 1
                ? tNow("Case #{number}: {subject}", {
                    number: first.case,
                    subject: first.subject,
                  })
                : tNow("{count} of your requests have a new answer.", {
                    count: cases.length,
                  })
            }
            icon={<IconMessage className="size-4 shrink-0" />}
            onPutAway={() =>
              away(...cases.map((one) => `${one.case} ${one.at}`))
            }
            title={t("BlackArk replied to you")}
          />
        ) : null}
        {showChat ? (
          <NoticeCard
            action={
              <Button onClick={() => setChatting(true)} size="sm">
                {t("Open the chat")}
              </Button>
            }
            detail={t("Your answer is in the chat with BlackArk.")}
            icon={<IconMessages className="size-4 shrink-0" />}
            onPutAway={() => away(`chat ${news?.chat?.at}`)}
            title={t("BlackArk replied in the chat")}
          />
        ) : null}
      </div>
      {chatting ? <LiveChatDialog onOpenChange={setChatting} /> : null}
    </>
  );
}

function NoticeCard({
  action,
  detail,
  icon,
  onPutAway,
  title,
}: {
  action: ReactNode;
  detail: string;
  icon: ReactNode;
  onPutAway: () => void;
  title: string;
}) {
  const t = useT();
  return (
    <div className="pointer-events-auto rounded-lg border bg-background p-3 shadow-lg">
      <div className="flex items-start gap-2">
        <p className="flex min-w-0 flex-1 items-center gap-2 font-medium text-sm">
          {icon}
          {title}
        </p>
        <Button
          aria-label={t("Hide this notice")}
          className="-mt-1 -mr-1"
          onClick={onPutAway}
          size="icon-sm"
          variant="ghost"
        >
          <IconX />
        </Button>
      </div>
      <p className="mt-1 line-clamp-2 break-words text-muted-foreground text-sm">
        {detail}
      </p>
      <div className="mt-3">{action}</div>
    </div>
  );
}
