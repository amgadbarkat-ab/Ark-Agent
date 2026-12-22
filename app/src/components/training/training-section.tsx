import { IconChevronRight, IconSchool } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PageRows, PageSection } from "@/components/layout/page-shell";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { useT } from "@/lib/i18n";
import { trainingQueryOptions } from "@/lib/training/queries";
import { requestState } from "./request-state";

/**
 * "Train your agents" on the Digital Team page (Amgad, 19 Dec 2026), for the administrator, and only
 * when BlackArk offers it here.
 */
export function TrainingSection() {
  const t = useT();
  const { data } = useQuery(trainingQueryOptions());
  if (!data?.available) return null;
  const current = data.requests.find(
    (one) => one.order && one.order.status !== "ended",
  );
  return (
    <PageSection title={t("Train your agents")}>
      <PageRows>
        <Item render={<Link to="/training" />} size="sm">
          <ItemMedia variant="icon">
            <IconSchool />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>{t("Trained by BlackArk's team")}</ItemTitle>
            <ItemDescription className="line-clamp-none">
              {current
                ? requestState(t, current)
                : t(
                    "Choose your digital employees and the goal. BlackArk's development team works on them every month until you cancel.",
                  )}
            </ItemDescription>
          </ItemContent>
          <ItemActions>
            <IconChevronRight className="size-4 text-muted-foreground" />
          </ItemActions>
        </Item>
      </PageRows>
    </PageSection>
  );
}
