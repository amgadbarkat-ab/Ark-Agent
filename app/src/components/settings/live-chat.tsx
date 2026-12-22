import { IconChevronRight, IconMessages } from "@tabler/icons-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import { dateLocale, tNow, useLanguage, useT } from "@/lib/i18n";
import { sendSupportChatMutationOptions } from "@/lib/support/mutations";
import {
  type SupportChat,
  supportChatQueryOptions,
} from "@/lib/support/queries";
import { queryClient } from "@/query-client";

/**
 * Chat with BlackArk (Amgad, 19 Dec 2026), in Help & support, for every customer: the person writes,
 * and BlackArk answers here: a person, or its automated assistant once that is on. What goes to BlackArk is said before
 * the first message; nothing else goes with it.
 */
export function LiveChatRow() {
  const t = useT();
  const language = useLanguage();
  const [open, setOpen] = useState(false);
  const chat = useQuery(supportChatQueryOptions(language, open));
  const last = chat.data?.messages.at(-1);
  const answered =
    chat.data?.status === "open" && last !== undefined && last.from !== "you";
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
              : t("Write and get the answer here, in the same place.")}
          </ItemDescription>
        </ItemContent>
        <ItemActions>
          <IconChevronRight className="size-4 text-muted-foreground" />
        </ItemActions>
      </Item>
      {open ? (
        <LiveChatDialog
          chat={chat.data}
          error={chat.error?.message ?? null}
          onOpenChange={setOpen}
        />
      ) : null}
    </>
  );
}

export function LiveChatDialog({
  chat,
  error,
  onOpenChange,
}: {
  chat: SupportChat | undefined;
  error: string | null;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [text, setText] = useState("");
  // Kept until the message is taken, so sending it again after a lost answer is not a second one.
  const [id, setId] = useState(() => crypto.randomUUID());
  const send = useMutation(sendSupportChatMutationOptions(queryClient));
  const end = useRef<HTMLDivElement>(null);
  const messages = chat?.messages ?? [];
  const count = messages.length;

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
  const problem = send.error?.message ?? error;

  return (
    <Dialog onOpenChange={onOpenChange} open>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Chat with BlackArk")}</DialogTitle>
          <DialogDescription>
            {chat && !chat.open
              ? t(
                  "BlackArk answers Monday to Friday, 09:00 to 18:00, Athens time. Write now and read the answer here later.",
                )
              : chat?.assistant
                ? t(
                    "BlackArk's automated assistant or a person answers here. You can close this window and come back.",
                  )
                : t(
                    "BlackArk answers here. You can close this window and come back.",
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
          {chat?.caseNumber ? (
            <p className="mt-3 text-muted-foreground text-sm">
              {tNow("This is now case #{number}. BlackArk answers it here.", {
                number: chat.caseNumber,
              })}
            </p>
          ) : null}
          {chat?.status === "closed" ? (
            <p className="mt-3 text-muted-foreground text-sm">
              {t("BlackArk closed this chat. Write again to start a new one.")}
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
          <Button
            className="self-end"
            disabled={!text.trim() || send.isPending}
            onClick={submit}
            size="sm"
            type="button"
          >
            {send.isPending ? tNow("Sending…") : t("Send")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
        {mine
          ? t("You")
          : message.from === "assistant"
            ? t("BlackArk's automated assistant")
            : t("BlackArk")}{" "}
        ·{" "}
        {new Date(message.at).toLocaleString(dateLocale(), {
          dateStyle: "short",
          timeStyle: "short",
        })}
      </p>
      <p className="mt-1 whitespace-pre-wrap break-words">{message.text}</p>
    </li>
  );
}
