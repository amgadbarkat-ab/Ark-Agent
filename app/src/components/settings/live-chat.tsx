import { IconChevronRight, IconMessages } from "@tabler/icons-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  SupportNewsMark,
  useAnswersShown,
} from "@/components/settings/support-news";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { dateLocale, tNow, useLanguage, useT } from "@/lib/i18n";
import { sendSupportChatMutationOptions } from "@/lib/support/mutations";
import {
  type SupportChat,
  supportChatAvailableQueryOptions,
  supportChatQueryOptions,
} from "@/lib/support/queries";
import { queryClient } from "@/query-client";

/**
 * Chat with BlackArk (Amgad, 19 and 22 Dec 2026), for customers with 24/7 Priority Support: the
 * person writes, gets one automatic reply, and can then talk to people at BlackArk (25 Dec 2026). What
 * goes to BlackArk is said before the first message.
 */
export function LiveChatRow() {
  const available = useQuery(supportChatAvailableQueryOptions());
  if (!available.data) return null;
  return (
    <>
      <ChatRow />
      <Separator />
    </>
  );
}

function ChatRow() {
  const t = useT();
  const language = useLanguage();
  const [open, setOpen] = useState(false);
  const chat = useQuery(supportChatQueryOptions(language, false));
  const last = chat.data?.messages.at(-1);
  // Without a case there is only the automatic reply.
  const answered =
    chat.data?.status === "open" &&
    chat.data.caseNumber !== null &&
    last?.from === "blackark";
  return (
    <>
      <Item
        render={<button onClick={() => setOpen(true)} type="button" />}
        size="sm"
      >
        <ItemMedia variant="icon">
          <IconMessages />
        </ItemMedia>
        <ItemContent>
          <ItemTitle>{t("Chat with BlackArk")}</ItemTitle>
          <ItemDescription>
            {answered
              ? t("BlackArk answered. Open the chat to read it.")
              : t("Write to BlackArk, and read the answer here.")}
          </ItemDescription>
        </ItemContent>
        <ItemActions>
          <SupportNewsMark of="chat" />
          <IconChevronRight className="size-4 text-muted-foreground" />
        </ItemActions>
      </Item>
      {open ? <LiveChatDialog onOpenChange={setOpen} /> : null}
    </>
  );
}

/** The same chat from the home screen: an icon in the empty band at its top, over nothing. */
export function LiveChatButton() {
  const t = useT();
  const available = useQuery(supportChatAvailableQueryOptions());
  const [open, setOpen] = useState(false);
  if (!available.data) return null;
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              aria-label={t("Chat with BlackArk")}
              className="relative text-muted-foreground"
              onClick={() => setOpen(true)}
              size="icon"
              variant="ghost"
            >
              <IconMessages className="size-4.5" />
              <SupportNewsMark
                className="absolute -top-0.5 -right-0.5"
                of="chat"
              />
            </Button>
          }
        />
        <TooltipContent side="bottom">{t("Chat with BlackArk")}</TooltipContent>
      </Tooltip>
      {open ? <LiveChatDialog onOpenChange={setOpen} /> : null}
    </>
  );
}

export function LiveChatDialog({
  onOpenChange,
}: {
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const { data: chat, error } = useQuery(
    supportChatQueryOptions(language, true),
  );
  const [text, setText] = useState("");
  // Kept until the message is taken, so sending it again after a lost answer is not a second one.
  const [id, setId] = useState(() => crypto.randomUUID());
  const [personId, setPersonId] = useState(() => crypto.randomUUID());
  const send = useMutation(sendSupportChatMutationOptions(queryClient));
  const end = useRef<HTMLDivElement>(null);
  const messages = chat?.messages ?? [];
  const count = messages.length;
  // A person's answers only (`r…`), as the news counts them.
  useAnswersShown(
    "chat",
    messages.findLast((one) => one.id.startsWith("r"))?.at,
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new message is what moves it down
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [count]);

  const submit = () => {
    if (!text.trim() || send.isPending) return;
    send.mutate(
      { id, text: text.trim(), language },
      {
        onSuccess: () => {
          setText("");
          setId(crypto.randomUUID());
        },
      },
    );
  };
  // An ordinary message, whose words BlackArk takes as a yes (`saysYes` in livechat.ts).
  const askPerson = () => {
    if (send.isPending) return;
    send.mutate(
      {
        id: personId,
        text: tNow("I would like to talk to a person."),
        language,
      },
      { onSuccess: () => setPersonId(crypto.randomUUID()) },
    );
  };
  const problem = send.error?.message ?? error?.message;

  return (
    <Dialog onOpenChange={onOpenChange} open>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Chat with BlackArk")}</DialogTitle>
          <DialogDescription>
            {t(
              "Your first message gets an automatic reply. You can then talk to a person at BlackArk here. Please do not share passwords, API keys, payment details, or sensitive personal data. Answers are for technical guidance only and do not change your contract, pricing, or refund terms.",
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="mt-4 overflow-y-auto">
          {count === 0 ? (
            <p className="text-muted-foreground text-sm">
              {t(
                "What goes to BlackArk: what you write, your language, your customer id, this computer's random id and the app version. Never your conversations, mail, files or keys.",
              )}
            </p>
          ) : (
            <ol
              aria-label={t("Chat with BlackArk")}
              aria-live="polite"
              className="space-y-3"
            >
              {messages.map((message) => (
                <ChatLine key={message.id} message={message} />
              ))}
            </ol>
          )}
          {chat?.caseNumber && chat.status === "open" ? (
            <p className="mt-3 text-muted-foreground text-sm">
              {tNow(
                "Your request number is #{number}. A person at BlackArk answers you here.",
                { number: chat.caseNumber },
              )}
            </p>
          ) : null}
          {chat?.status === "closed" ? (
            <p className="mt-3 text-muted-foreground text-sm">
              {t("This chat is closed. Write again to start a new one.")}
            </p>
          ) : null}
          <div ref={end} />
        </DialogBody>
        <DialogFooter className="mt-4 flex-col items-stretch gap-2 sm:flex-col">
          {problem ? (
            <p className="text-destructive text-sm" role="alert">
              {problem}
            </p>
          ) : null}
          {chat && !chat.canWrite ? (
            <p className="text-muted-foreground text-sm">
              {t(
                "You can read this chat. To write to BlackArk, use Write to BlackArk in Help & support.",
              )}
            </p>
          ) : (
            <>
              <Textarea
                aria-label={t("Your message")}
                maxLength={4000}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    submit();
                  }
                }}
                placeholder={t(
                  "Write a message. Never a password or a card number.",
                )}
                rows={3}
                value={text}
              />
              <div className="flex items-center justify-end gap-2">
                {chat?.status === "open" && !chat.caseNumber && count > 0 ? (
                  <Button
                    disabled={send.isPending}
                    onClick={askPerson}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {t("Talk to a person")}
                  </Button>
                ) : null}
                <Button
                  disabled={!text.trim() || send.isPending}
                  onClick={submit}
                  size="sm"
                  type="button"
                >
                  {send.isPending ? tNow("Sending…") : t("Send")}
                </Button>
              </div>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** BlackArk's words, as text, with only its own site's addresses as links. */
function withLinks(text: string) {
  return text.split(/(https:\/\/blackark\.uk\/[\w./-]*)/).map((part, index) =>
    index % 2 ? (
      <a
        className="underline underline-offset-2"
        href={part}
        // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text never move
        key={index}
        rel="noopener noreferrer"
        target="_blank"
      >
        {part}
      </a>
    ) : (
      part
    ),
  );
}

function ChatLine({ message }: { message: SupportChat["messages"][number] }) {
  const t = useT();
  const mine = message.from === "you";
  return (
    <li
      className={
        mine
          ? "ml-8 rounded-md bg-muted px-3 py-2 text-sm"
          : "mr-8 rounded-md border-l-2 border-primary bg-muted/40 px-3 py-2 text-sm"
      }
    >
      <p className="text-muted-foreground text-xs">
        {mine ? t("You") : t("BlackArk")} ·{" "}
        {new Date(message.at).toLocaleString(dateLocale(), {
          dateStyle: "short",
          timeStyle: "short",
        })}
      </p>
      <p className="mt-1 whitespace-pre-wrap break-words">
        {mine ? message.text : withLinks(message.text)}
      </p>
    </li>
  );
}
