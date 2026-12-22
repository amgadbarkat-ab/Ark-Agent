import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { PageRows, PageSection } from "@/components/layout/page-shell";
import { euros } from "@/components/settings/private-server-section";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Separator } from "@/components/ui/separator";
import { openPage } from "@/lib/external-links";
import { useT } from "@/lib/i18n";
import {
  discardTrainingMutationOptions,
  orderTrainingMutationOptions,
} from "@/lib/training/mutations";
import {
  type TrainingTierPrice,
  trainingTextPath,
  trainingTextQueryOptions,
} from "@/lib/training/queries";
import { queryClient } from "@/query-client";
import {
  maskCounts,
  type TrainingLine,
  type TrainingPackage,
} from "../../../../shared/training";

/** Chats are long: so many are put on the page at a time, until all of them are there. */
const CHATS_AT_ONCE = 10;

/** A part of what is sent, closed until it is opened. */
function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="px-4 py-3">
      <summary className="cursor-pointer text-sm">{title}</summary>
      <div className="mt-2 whitespace-pre-wrap break-words text-muted-foreground text-sm">
        {children}
      </div>
    </details>
  );
}

/** Every chat that goes, a few more at each press. */
function Chats({ chats, name }: { chats: TrainingLine[][]; name: string }) {
  const t = useT();
  const [shown, setShown] = useState(CHATS_AT_ONCE);
  return (
    <>
      {chats
        .slice(0, shown)
        .map((chat) =>
          chat
            .map(
              (line) =>
                `${line.who === "person" ? t("You") : name}: ${line.text}`,
            )
            .join("\n"),
        )
        .join("\n\n———\n\n")}
      {chats.length > shown ? (
        <div className="mt-3">
          <Button
            onClick={() => setShown((now) => now + CHATS_AT_ONCE)}
            size="sm"
            variant="outline"
          >
            {t("Show more: {count} left", { count: chats.length - shown })}
          </Button>
        </div>
      ) : null}
    </>
  );
}

function AgentParts({ agent }: { agent: TrainingPackage["agents"][number] }) {
  const t = useT();
  const parts: Array<[string, ReactNode]> = [
    [t("Instructions"), agent.instructions],
  ];
  if (agent.skills.length)
    parts.push([
      t("Skills: {count}", { count: agent.skills.length }),
      agent.skills
        .map((one) => `${one.name}\n${one.summary}\n${one.instructions}`)
        .join("\n\n"),
    ]);
  if (agent.tools.length)
    parts.push([
      t("Names of its tools: {count}", { count: agent.tools.length }),
      agent.tools.join("\n"),
    ]);
  if (agent.memories.length)
    parts.push([
      t("What it remembers: {count}", { count: agent.memories.length }),
      agent.memories.join("\n"),
    ]);
  if (agent.conversations?.length)
    parts.push([
      t("Your chats with it: {count}", { count: agent.conversations.length }),
      <Chats chats={agent.conversations} key="chats" name={agent.name} />,
    ]);
  return (
    <PageRows>
      {parts.map(([title, body], index) => (
        <div key={title}>
          <Part title={title}>{body}</Part>
          {index !== parts.length - 1 && <Separator />}
        </div>
      ))}
    </PageRows>
  );
}

/** Everything that would go to BlackArk, to read, then to agree to and pay for. */
export function TrainingPreview({
  requestId,
  agents,
  tiers,
  onClose,
}: {
  requestId: string;
  agents: number;
  tiers: TrainingTierPrice[];
  onClose: () => void;
}) {
  const t = useT();
  const text = useQuery(trainingTextQueryOptions(requestId));
  const order = useMutation(orderTrainingMutationOptions(queryClient));
  const discard = useMutation(discardTrainingMutationOptions(queryClient));
  const [agreed, setAgreed] = useState(false);
  if (text.isPending) return null;
  if (text.error)
    return (
      <p className="mt-6 text-destructive text-sm" role="alert">
        {text.error.message}
      </p>
    );
  const sent = text.data;
  const covered = Object.values(maskCounts(JSON.stringify(sent))).reduce(
    (sum, one) => sum + one,
    0,
  );
  const tier = tiers.find((one) => agents <= one.upTo);
  return (
    <>
      <PageSection
        description={t(
          "This is all of it, word for word. Nothing has left this computer.",
        )}
        title={t("What BlackArk will receive")}
      >
        <PageRows>
          <Part title={t("The goal")}>{sent.goal}</Part>
          {sent.context ? (
            <>
              <Separator />
              <Part title={t("About your business")}>{sent.context}</Part>
            </>
          ) : null}
        </PageRows>
        <p className="mt-3 text-muted-foreground text-sm">
          {covered > 0
            ? t(
                "{count} personal details were covered, such as [phone] or [email]. Names can remain: open each part and check.",
                { count: covered },
              )
            : t(
                "No phone numbers, addresses or keys were found to cover. Names can remain: open each part and check.",
              )}
        </p>
        {sent.conversationsLeftOut > 0 ? (
          <p className="mt-2 text-muted-foreground text-sm">
            {t("The {count} oldest chats did not fit and stay here.", {
              count: sent.conversationsLeftOut,
            })}
          </p>
        ) : null}
      </PageSection>
      {sent.agents.map((agent, index) => (
        <PageSection
          description={agent.title}
          // Two employees may share a name, and the package has no ids.
          // biome-ignore lint/suspicious/noArrayIndexKey: the list never changes.
          key={index}
          title={agent.name}
        >
          <AgentParts agent={agent} />
        </PageSection>
      ))}
      <PageSection title={t("Agree and pay")}>
        <p className="mt-4 text-sm">
          <a className="underline" download href={trainingTextPath(requestId)}>
            {t("Save the whole text as a file")}
          </a>
        </p>
        <div className="mt-4 flex items-start gap-2">
          <Checkbox
            checked={agreed}
            id="training-agree"
            onCheckedChange={(checked) => setAgreed(checked === true)}
          />
          <label className="text-sm" htmlFor="training-agree">
            {t(
              "I have read it, and my business may share it. BlackArk may use it only to train these digital employees, its staff may read it, and it is deleted 1 week after the training ends. Where it holds personal data, BlackArk handles it for us under our data processing agreement.",
            )}
          </label>
        </div>
        {tier ? (
          <p className="mt-4 text-sm">
            {t(
              "{price} a month, excluding VAT, until you cancel. After you cancel, it runs to the end of the paid month.",
              { price: euros(tier.monthlyCents) },
            )}
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button
            disabled={!agreed || !tier || order.isPending}
            onClick={() =>
              order.mutate(requestId, {
                onSuccess: ({ buyUrl }) => {
                  openPage(buyUrl);
                  onClose();
                },
              })
            }
            size="lg"
          >
            {order.isPending ? t("Opening…") : t("Agree and go to payment")}
          </Button>
          <Button
            disabled={discard.isPending}
            onClick={() => discard.mutate(requestId, { onSuccess: onClose })}
            size="lg"
            variant="ghost"
          >
            {discard.isPending
              ? t("Deleting…")
              : t("Delete it and start again")}
          </Button>
        </div>
        {order.error || discard.error ? (
          <p className="mt-2 text-destructive text-sm" role="alert">
            {(order.error ?? discard.error)?.message}
          </p>
        ) : null}
      </PageSection>
    </>
  );
}
