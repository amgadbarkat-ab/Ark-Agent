import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  PageEmpty,
  PageRows,
  PageSection,
} from "@/components/layout/page-shell";
import { euros } from "@/components/settings/private-server-section";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { agentListQueryOptions } from "@/lib/agents/queries";
import { useT } from "@/lib/i18n";
import { prepareTrainingMutationOptions } from "@/lib/training/mutations";
import type { TrainingTierPrice } from "@/lib/training/queries";
import { queryClient } from "@/query-client";
import {
  MAX_TRAINING_AGENTS,
  MAX_TRAINING_CONTEXT,
  MAX_TRAINING_GOAL,
  MAX_TRAINING_MONTHS,
} from "../../../../shared/training";

/** Who is trained, for what, and what goes along. Ends in the package, made here and read next. */
export function TrainingForm({
  tiers,
  onPrepared,
}: {
  tiers: TrainingTierPrice[];
  onPrepared: (requestId: string) => void;
}) {
  const t = useT();
  const agents = useQuery(agentListQueryOptions());
  const prepare = useMutation(prepareTrainingMutationOptions(queryClient));
  const [chosen, setChosen] = useState<string[]>([]);
  const [goal, setGoal] = useState("");
  const [context, setContext] = useState("");
  const [months, setMonths] = useState("3");
  const [includeChats, setIncludeChats] = useState(false);

  // The product's own employees are BlackArk's already.
  const team = agents.data?.filter((one) => one.canManage && !one.systemOwned);
  const tier = tiers.find((one) => chosen.length <= one.upTo);
  const target = Number(months);
  const monthsOk =
    Number.isInteger(target) && target >= 1 && target <= MAX_TRAINING_MONTHS;
  const tooMany = chosen.length > MAX_TRAINING_AGENTS;
  const ready = chosen.length > 0 && !tooMany && goal.trim() !== "" && monthsOk;

  return (
    <>
      <PageSection
        description={t(
          "The price is the cheapest that covers the number you choose, a month, excluding VAT.",
        )}
        title={t("Who should be trained?")}
      >
        {agents.isPending ? null : agents.error ? (
          <p className="mt-4 text-destructive text-sm" role="alert">
            {t("Your digital team couldn't be loaded.")}
          </p>
        ) : !team?.length ? (
          <PageEmpty>
            {t("You don't have digital employees of your own to train yet.")}
          </PageEmpty>
        ) : (
          <PageRows>
            {team.map((agent, index) => (
              <div key={agent.id}>
                <Item size="sm">
                  <ItemMedia>
                    <Checkbox
                      aria-label={agent.name}
                      checked={chosen.includes(agent.id)}
                      onCheckedChange={(checked) =>
                        setChosen((now) =>
                          checked === true
                            ? [...now, agent.id]
                            : now.filter((id) => id !== agent.id),
                        )
                      }
                    />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle>{agent.name}</ItemTitle>
                    <ItemDescription className="line-clamp-none">
                      {agent.mine
                        ? agent.title
                        : t(
                            "{title}. A colleague's: goes without its memories and chats.",
                            { title: agent.title },
                          )}
                    </ItemDescription>
                  </ItemContent>
                </Item>
                {index !== team.length - 1 && <Separator />}
              </div>
            ))}
          </PageRows>
        )}
        <p aria-live="polite" className="mt-3 text-sm">
          {tooMany
            ? t("Choose at most {count}.", { count: MAX_TRAINING_AGENTS })
            : chosen.length > 0 && tier
              ? t("{count} chosen: {price} a month, excluding VAT.", {
                  count: chosen.length,
                  price: euros(tier.monthlyCents),
                })
              : tiers
                  .map((one) =>
                    t("Up to {count}: {price}", {
                      count: one.upTo,
                      price: euros(one.monthlyCents),
                    }),
                  )
                  .join(" · ")}
        </p>
      </PageSection>

      <PageSection title={t("What should they reach?")}>
        <div className="mt-4 flex flex-col gap-5">
          <Field>
            <FieldLabel htmlFor="training-goal">{t("The goal")}</FieldLabel>
            <Textarea
              id="training-goal"
              maxLength={MAX_TRAINING_GOAL}
              onChange={(event) => setGoal(event.target.value)}
              placeholder={t(
                "For example: answers every booking question without asking me.",
              )}
              rows={3}
              value={goal}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="training-context">
              {t("About your business")}
            </FieldLabel>
            <Textarea
              id="training-context"
              maxLength={MAX_TRAINING_CONTEXT}
              onChange={(event) => setContext(event.target.value)}
              placeholder={t(
                "What you do, who your customers are, how you speak to them, and the rules that must be kept.",
              )}
              rows={5}
              value={context}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="training-months">
              {t(
                "In how many months would you like to be there? (1 to {max})",
                {
                  max: MAX_TRAINING_MONTHS,
                },
              )}
            </FieldLabel>
            <Input
              aria-invalid={!monthsOk}
              className="max-w-24"
              id="training-months"
              max={MAX_TRAINING_MONTHS}
              min={1}
              onChange={(event) => setMonths(event.target.value)}
              type="number"
              value={months}
            />
            <p className="text-muted-foreground text-sm">
              {t(
                "This is your target. The service goes on, and is billed every month, until you cancel.",
              )}
            </p>
          </Field>
        </div>
      </PageSection>

      <PageSection title={t("Your chats with them")}>
        <div className="mt-4 flex items-start gap-2">
          <Checkbox
            checked={includeChats}
            id="training-chats"
            onCheckedChange={(checked) => setIncludeChats(checked === true)}
          />
          <label className="text-sm" htmlFor="training-chats">
            {t("Include my own chats with the ones I chose")}
          </label>
        </div>
        <p className="mt-2 text-muted-foreground text-sm">
          {t(
            "They show BlackArk how you work together. Phone numbers, email addresses, tax, identity and card numbers, passwords and keys are covered first, on this computer, when they are written in a usual way. Names, and what is said about a person, can remain.",
          )}
        </p>
        <p className="mt-2 text-muted-foreground text-sm">
          {t(
            "If your business handles health data, such as a clinic or a laboratory, leave this off unless your data protection adviser has agreed.",
          )}
        </p>
      </PageSection>

      <div className="mt-8 flex flex-col items-start gap-2">
        <Button
          disabled={!ready || prepare.isPending}
          onClick={() =>
            prepare.mutate(
              {
                agentIds: chosen,
                goal: goal.trim(),
                context: context.trim(),
                months: target,
                includeChats,
              },
              { onSuccess: (request) => onPrepared(request.id) },
            )
          }
          size="lg"
        >
          {prepare.isPending ? t("Preparing…") : t("See what will be sent")}
        </Button>
        <p className="text-muted-foreground text-sm">
          {t("Nothing is sent and nothing is charged yet.")}
        </p>
        {prepare.error ? (
          <p className="text-destructive text-sm" role="alert">
            {prepare.error.message}
          </p>
        ) : null}
      </div>
    </>
  );
}
