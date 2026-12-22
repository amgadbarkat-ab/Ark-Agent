import { IconCreditCard, IconRobot, IconSparkles } from "@tabler/icons-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, useSearch } from "@tanstack/react-router";
import React, { useEffect, useState } from "react";
import {
  PageEmpty,
  PageRows,
  PageSection,
  PageShell,
} from "@/components/layout/page-shell";
import { ActivationSection } from "@/components/settings/activation-section";
import { CloudRunningSection } from "@/components/settings/cloud-running";
import { TrialSection } from "@/components/settings/trial-section";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import {
  cancelPlanMutationOptions,
  choosePlanMutationOptions,
  openBillingPortalMutationOptions,
} from "@/lib/account/mutations";
import {
  type AccountOverview,
  accountQueryOptions,
  formatEur,
  type PlanOffer,
} from "@/lib/account/queries";
import { currentUserQueryOptions } from "@/lib/auth/queries";
import { dateLocale, sentenceNow, tNow, useT } from "@/lib/i18n";
import { usePurchasesAllowed } from "@/lib/store-app";
import {
  type AgentAllowance,
  agentAllowanceQueryOptions,
} from "@/lib/trial/queries";
import { queryClient } from "@/query-client";
import {
  AGENT_TIERS,
  planHasAgentTiers,
  trialDaysLeft,
} from "../../../../../shared/plans";

export const Route = createFileRoute("/_authed/settings/plan")({
  // `paid` is put on the address by the payment page when the customer comes back from paying.
  validateSearch: (search: Record<string, unknown>): { paid?: string } =>
    search.paid === undefined ? {} : { paid: String(search.paid) },
  component: PlanPage,
});

/** How long the page keeps asking whether a payment or a change has landed, before saying it is slow. */
const CONFIRM_FOR_MS = 90_000;
const CONFIRM_EVERY_MS = 2_000;

/** Where the person is sent to pay or manage billing: a different site, so a full navigation. */
function goTo(address: string) {
  window.location.assign(address);
}

function statusLine(
  account: AccountOverview["account"],
  waiting: boolean,
  purchasesAllowed: boolean,
): string {
  if (waiting) return tNow("Waiting for confirmation");
  // The server's wording for an account with no plan tells the person to choose one, which inside a
  // store app is an invitation to buy and may not be made there (docs/ark/19-mobile.md).
  if (
    !purchasesAllowed &&
    (account.blockedCode === "no_plan" ||
      account.blockedCode === "canceled" ||
      account.blockedCode === "trial_ended")
  ) {
    return tNow("This account does not have an active plan.");
  }
  const until = account.currentPeriodEnd
    ? new Date(account.currentPeriodEnd).toLocaleDateString(dateLocale())
    : null;
  if (!account.canRun && account.blockedReason)
    return sentenceNow(account.blockedReason);
  if (account.cancelAtPeriodEnd) {
    return until
      ? tNow("Ends on {until}", { until: until })
      : tNow("Ends at the end of this period");
  }
  switch (account.subscriptionStatus) {
    case "past_due":
      return tNow(
        "The last payment did not go through. Update your card to keep it.",
      );
    case "trialing": {
      if (!account.currentPeriodEnd || !until) return tNow("On a trial");
      const left = trialDaysLeft(new Date(account.currentPeriodEnd));
      return left === 1
        ? tNow("Trial: 1 day left (ends {until})", { until })
        : tNow("Trial: {days} days left (ends {until})", { days: left, until });
    }
    default:
      return until
        ? tNow("Renews on {until}", { until: until })
        : tNow("Active");
  }
}

function workingLine(
  account: AccountOverview["account"],
  agents: AgentAllowance | null | undefined,
): string {
  /*
   * Where a licence sets how many digital employees this install may have, that is the number to show:
   * how many there are of how many are allowed, the limit that is enforced when one is added. Not how
   * many are busy this minute against the plan's run limit, which read "0 of 15 working now" with two
   * employees made (Amgad's test, 15 Dec 2026).
   */
  if (agents && agents.limit !== null) {
    return tNow("{inUse} of {limit}", {
      inUse: agents.inUse,
      limit: agents.limit,
    });
  }
  const limit =
    account.maxActiveBots === null
      ? tNow("no limit")
      : String(account.maxActiveBots);
  return account.maxActiveBots === null
    ? tNow("{activeBots} working now, no limit", {
        activeBots: account.activeBots,
      })
    : tNow("{activeBots} of {limit} working now", {
        activeBots: account.activeBots,
        limit: limit,
      });
}

/**
 * Whether the account is waiting for the payment provider to say something.
 *
 * A payment is confirmed by the provider telling the server, which is a moment after the customer
 * lands back here. Until it has, the account still says "no plan", which is true and alarming, so the
 * page says what is happening and asks again by itself. A change of plan is confirmed the same way.
 */
function isWaiting(
  account: AccountOverview["account"] | undefined,
  paid: unknown,
  requested: string | null,
): boolean {
  if (!account) return false;
  const paidAndNotYetSeen =
    paid !== undefined &&
    !account.canRun &&
    (account.blockedCode === "no_plan" ||
      account.blockedCode === "canceled" ||
      account.blockedCode === "trial_ended");
  return (
    paidAndNotYetSeen || (requested !== null && account.planId !== requested)
  );
}

function PlanPage() {
  const t = useT();
  const { paid } = useSearch({ strict: false }) as { paid?: unknown };
  /** A plan the customer asked to move to, until the account shows it. */
  const [requested, setRequested] = useState<string | null>(null);
  const [gaveUp, setGaveUp] = useState(false);
  const overview = useQuery(accountQueryOptions());
  const currentUser = useQuery(currentUserQueryOptions());
  const agents = useQuery(agentAllowanceQueryOptions()).data;
  const choose = useMutation(choosePlanMutationOptions());
  const portal = useMutation(openBillingPortalMutationOptions());
  const cancel = useMutation(cancelPlanMutationOptions(queryClient));
  const [confirmCancel, setConfirmCancel] = useState(false);

  const waiting = isWaiting(overview.data?.account, paid, requested);
  const { refetch } = overview;
  /*
   * Ask again until the provider has told the server, then stop, and give up after a while with an
   * honest sentence. A timer of our own rather than the query's refetch interval: that one also
   * stops while the tab is in the background, and the customer may well be paying in another.
   */
  useEffect(() => {
    if (!waiting) {
      setGaveUp(false);
      return;
    }
    if (gaveUp) return;
    const giveUp = setTimeout(() => setGaveUp(true), CONFIRM_FOR_MS);
    const ask = setInterval(() => void refetch(), CONFIRM_EVERY_MS);
    return () => {
      clearTimeout(giveUp);
      clearInterval(ask);
    };
  }, [waiting, gaveUp, refetch]);

  const data = overview.data;
  const failure = choose.error ?? portal.error ?? cancel.error;
  /*
   * Inside a store app this screen is a statement of what the account has and nothing more: no plans,
   * no prices, no billing, no cloud add-on, no sentence about choosing or changing a plan. Those are
   * sold on the website, and the app may neither sell them nor point there (docs/ark/19-mobile.md).
   */
  const purchasesAllowed = usePurchasesAllowed();

  return (
    <PageShell
      description={
        purchasesAllowed
          ? t(
              "What you have, how much of it is in use, and how to change it. A digital employee counts only while it is working.",
            )
          : t(
              "What you have and how much of it is in use. A digital employee counts only while it is working.",
            )
      }
      title={t("Plan")}
    >
      {overview.isPending ? null : overview.error || !data ? (
        <p className="mt-4 text-destructive text-sm" role="alert">
          {t("Could not load your plan.")}
        </p>
      ) : (
        <>
          {waiting ? (
            <p className="mt-4 text-sm" role="status">
              {gaveUp
                ? t(
                    "This is taking longer than usual. If your plan does not appear soon, contact us and we will sort it out.",
                  )
                : requested !== null
                  ? t("Changing your plan. This page updates by itself.")
                  : t(
                      "Thank you. We are confirming your payment. This page updates by itself.",
                    )}
            </p>
          ) : null}
          {!waiting && !data.account.canRun && data.account.blockedReason ? (
            <p className="mt-4 text-sm" role="status">
              {!purchasesAllowed &&
              (data.account.blockedCode === "no_plan" ||
                data.account.blockedCode === "canceled" ||
                data.account.blockedCode === "trial_ended")
                ? t("This account does not have an active plan.")
                : data.account.blockedCode === "no_plan"
                  ? t("Choose a plan to start your digital employees.")
                  : sentenceNow(data.account.blockedReason)}
            </p>
          ) : null}
          {failure ? (
            <p className="mt-4 text-destructive text-sm" role="alert">
              {failure.message}
            </p>
          ) : null}

          <PageSection
            description={
              // A licence says how many: "no limit" was wrong beside "0 of 5" (22 Dec 2026).
              agents && agents.limit !== null
                ? agents.limit === 1
                  ? t("Your licence covers 1 digital employee.")
                  : tNow(
                      "Your licence covers up to {limit} digital employees.",
                      {
                        limit: agents.limit,
                      },
                    )
                : // Only where there is no licence at all (null: the server has no activation). Not while
                  // that is still being asked, nor for a licence without a limit.
                  agents === null &&
                    data.billing.mode === "internal" &&
                    data.account.subscriptionStatus !== "trialing"
                  ? t(
                      "This deployment is run by your company: nobody pays and there is no limit.",
                    )
                  : undefined
            }
            title={t("Your plan")}
          >
            <PageRows>
              <Item size="sm">
                <ItemMedia variant="icon">
                  <IconSparkles />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{data.account.planName}</ItemTitle>
                  <ItemDescription className="line-clamp-none">
                    {statusLine(data.account, waiting, purchasesAllowed)}
                  </ItemDescription>
                </ItemContent>
              </Item>
              <Separator />
              <Item size="sm">
                <ItemMedia variant="icon">
                  <IconRobot />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>{t("Digital employees")}</ItemTitle>
                  <ItemDescription>
                    {workingLine(data.account, agents)}
                  </ItemDescription>
                </ItemContent>
              </Item>
            </PageRows>
          </PageSection>

          <ActivationSection admin={currentUser.data?.role === "admin"} />

          <TrialSection admin={currentUser.data?.role === "admin"} />

          {purchasesAllowed && data.billing.mode === "subscriptions" ? (
            <PageSection
              description={t(
                "Every plan is for one person. Switch any time; your digital employees keep their work.",
              )}
              title={t("Plans")}
            >
              {data.plans.length === 0 ? (
                <PageEmpty>{t("No plans are on offer right now.")}</PageEmpty>
              ) : (
                <PageRows>
                  {data.plans.map((plan, index) => (
                    <React.Fragment key={plan.id}>
                      <PlanRow
                        busy={choose.isPending || waiting}
                        current={
                          plan.id === data.account.planId && data.account.canRun
                        }
                        onChoose={() =>
                          choose.mutate(plan.id, {
                            onSuccess: (chosen) => {
                              if ("checkoutUrl" in chosen) {
                                goTo(chosen.checkoutUrl);
                              } else {
                                setRequested(plan.id);
                              }
                            },
                          })
                        }
                        plan={plan}
                        selfService={data.billing.selfService}
                      />
                      {index !== data.plans.length - 1 && <Separator />}
                    </React.Fragment>
                  ))}
                </PageRows>
              )}
              {!data.billing.selfService ? (
                <p className="mt-4 text-muted-foreground text-sm">
                  {t(
                    "Online payment is not available yet. Contact us to start or change a plan.",
                  )}
                </p>
              ) : null}
            </PageSection>
          ) : null}

          {purchasesAllowed &&
          data.billing.mode === "subscriptions" &&
          data.account.canRun ? (
            <CloudRunningSection />
          ) : null}

          {purchasesAllowed &&
          data.billing.mode === "subscriptions" &&
          data.billing.selfService ? (
            <PageSection title={t("Billing")}>
              <PageRows>
                <Item size="sm">
                  <ItemMedia variant="icon">
                    <IconCreditCard />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle>{t("Cards and invoices")}</ItemTitle>
                    <ItemDescription>
                      {t("Update your card, or download an invoice.")}
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Button
                      disabled={portal.isPending}
                      onClick={() =>
                        portal.mutate(undefined, {
                          onSuccess: ({ portalUrl }) => goTo(portalUrl),
                        })
                      }
                      size="sm"
                      variant="outline"
                    >
                      {t("Manage billing")}
                    </Button>
                  </ItemActions>
                </Item>
                {data.account.canRun && !data.account.cancelAtPeriodEnd ? (
                  <>
                    <Separator />
                    <Item size="sm">
                      <ItemContent>
                        <ItemTitle>{t("Cancel")}</ItemTitle>
                        <ItemDescription>
                          {confirmCancel
                            ? t(
                                "Your digital employees keep working until the end of the period you have paid for. Cancel now?",
                              )
                            : t("Stop renewing at the end of this period.")}
                        </ItemDescription>
                      </ItemContent>
                      <ItemActions>
                        {confirmCancel ? (
                          <>
                            <Button
                              onClick={() => setConfirmCancel(false)}
                              size="sm"
                              variant="ghost"
                            >
                              {t("Keep my plan")}
                            </Button>
                            <Button
                              disabled={cancel.isPending}
                              onClick={() => {
                                cancel.mutate(undefined, {
                                  onSettled: () => setConfirmCancel(false),
                                });
                              }}
                              size="sm"
                              variant="destructive"
                            >
                              {cancel.isPending
                                ? tNow("Cancelling…")
                                : t("Cancel plan")}
                            </Button>
                          </>
                        ) : (
                          <Button
                            onClick={() => setConfirmCancel(true)}
                            size="sm"
                            variant="outline"
                          >
                            {t("Cancel plan")}
                          </Button>
                        )}
                      </ItemActions>
                    </Item>
                  </>
                ) : null}
              </PageRows>
            </PageSection>
          ) : null}
        </>
      )}
    </PageShell>
  );
}

/**
 * The picture beside each plan, from the company's characters (brand/README.md): ArkAgent's own for the
 * plan that is one digital employee, and the Ark Team roster for the plans that run many. A plan with
 * no entry (the internal one is never listed) simply has no picture.
 */
const PLAN_PICTURE: Record<string, string> = {
  agent: "/brand/arkagent-portrait.jpg",
  team: "/brand/team/faces.jpg",
  enterprise: "/brand/team/faces.jpg",
};

function PlanRow({
  busy,
  current,
  onChoose,
  plan,
  selfService,
}: {
  busy: boolean;
  current: boolean;
  onChoose: () => void;
  plan: PlanOffer;
  selfService: boolean;
}) {
  const t = useT();
  const picture = PLAN_PICTURE[plan.id];
  return (
    <Item size="sm">
      {picture ? (
        <ItemMedia variant="image">
          <img alt="" src={picture} />
        </ItemMedia>
      ) : null}
      <ItemContent>
        <ItemTitle>
          {sentenceNow(plan.name)}
          <span className="font-normal text-muted-foreground text-xs">
            {planHasAgentTiers(plan.id)
              ? tNow("From {price} per person a month", {
                  price: formatEur(AGENT_TIERS[0]?.priceEurCents ?? 0),
                })
              : tNow("{price} a month", {
                  price: formatEur(plan.priceEurCents),
                })}
          </span>
        </ItemTitle>
        <ItemDescription className="line-clamp-none">
          {sentenceNow(plan.summary)}
        </ItemDescription>
        {planHasAgentTiers(plan.id) ? (
          // Ark Team's tiers (v0.1.49), each per person a month, before tax.
          <ItemDescription className="line-clamp-none">
            {tNow(
              "{first} digital employees per person: {firstPrice}. {second}: {secondPrice}. {third}: {thirdPrice}.",
              {
                first: AGENT_TIERS[0]?.agentsPerSeat ?? 5,
                firstPrice: formatEur(AGENT_TIERS[0]?.priceEurCents ?? 0),
                second: AGENT_TIERS[1]?.agentsPerSeat ?? 10,
                secondPrice: formatEur(AGENT_TIERS[1]?.priceEurCents ?? 0),
                third: AGENT_TIERS[2]?.agentsPerSeat ?? 20,
                thirdPrice: formatEur(AGENT_TIERS[2]?.priceEurCents ?? 0),
              },
            )}
          </ItemDescription>
        ) : null}
      </ItemContent>
      <ItemActions>
        {current ? (
          <span className="text-muted-foreground text-sm">
            {t("Your plan")}
          </span>
        ) : (
          <Button
            aria-label={t("Choose {name}", { name: plan.name })}
            disabled={busy || !selfService}
            onClick={onChoose}
            size="sm"
            variant="outline"
          >
            {t("Choose")}
          </Button>
        )}
      </ItemActions>
    </Item>
  );
}
