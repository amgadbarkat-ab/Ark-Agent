import { IconPhoneCall, IconShieldCheck } from "@tabler/icons-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  PageRows,
  PageSection,
  PageShell,
} from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/lib/i18n";
import {
  approvalSwitchQueryOptions,
  setApprovalCallsMutationOptions,
} from "@/lib/phone/queries";
import { queryClient } from "@/query-client";

export const Route = createFileRoute("/_authed/admin/phone-approval")({
  component: PhoneApprovalAdminPage,
});

/**
 * The administrator's switch for approving by phone (Amgad's test, 15 Dec 2026, #56).
 *
 * The person's screen said "Phone approval is off… An administrator turns it on", and there was no
 * switch to find. It is here, with the other things an administrator decides for the whole business.
 * On needs three things: the phone answering add-on, a phone line set up and switched on under
 * Settings, then Connect your Data, and this switch. Before the line is there the switch is shown,
 * off and disabled, with what it needs. Every change is written to the audit log by the server.
 */
function PhoneApprovalAdminPage() {
  const t = useT();
  const state = useQuery(approvalSwitchQueryOptions());
  const toggle = useMutation(setApprovalCallsMutationOptions(queryClient));
  return (
    <PageShell
      description={t(
        "A digital employee waiting for a person's approval can ring their own phone through the business's phone line. They answer with their PIN and the keypad.",
      )}
      title={t("Phone approval")}
    >
      <PageSection title={t("For the whole business")}>
        {state.isPending ? null : state.error ? (
          <p className="text-destructive text-sm" role="alert">
            {t(state.error.message)}
          </p>
        ) : (
          <PageRows>
            <Item size="sm">
              <ItemMedia variant="icon">
                <IconPhoneCall />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>{t("Ring through the phone line")}</ItemTitle>
                <ItemDescription className="line-clamp-none">
                  {!state.data.ready
                    ? t(
                        "Phone approval rings through the business's phone line. Buy phone answering and set up the line under Settings, then Connect your Data, then Phone line, first.",
                      )
                    : state.data.on
                      ? t(
                          "On. A waiting approval may ring its person, who set a number and PIN under Settings, then Phone approval. Each call is paid from the phone balance.",
                        )
                      : t(
                          "Off. No approval rings anyone. Each person sets their number and PIN under Settings, then Phone approval.",
                        )}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Switch
                  aria-label={t("Ring through the phone line")}
                  checked={state.data.on}
                  disabled={!state.data.ready || toggle.isPending}
                  onCheckedChange={(on) => toggle.mutate(on)}
                />
              </ItemActions>
              {!state.data.ready ? (
                <ItemFooter>
                  <Button
                    render={<Link to="/settings/connected-accounts" />}
                    size="sm"
                    variant="outline"
                  >
                    {t("Open Connect your Data")}
                  </Button>
                </ItemFooter>
              ) : null}
              {toggle.error ? (
                <ItemFooter>
                  <p className="text-destructive text-sm" role="alert">
                    {t(toggle.error.message)}
                  </p>
                </ItemFooter>
              ) : null}
            </Item>
            <Separator />
            <Item size="sm">
              <ItemMedia variant="icon">
                <IconShieldCheck />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>{t("Never by phone")}</ItemTitle>
                <ItemDescription className="line-clamp-none">
                  {t(
                    "Browser and computer actions, and anything that moves money, are never approved by phone, whoever asks. Every change is recorded in Admin, then Audit.",
                  )}
                </ItemDescription>
              </ItemContent>
            </Item>
          </PageRows>
        )}
      </PageSection>
    </PageShell>
  );
}
