import { useQuery } from "@tanstack/react-query";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemTitle,
} from "@/components/ui/item";
import {
  type AgentUsagePeriod,
  agentUsageQueryOptions,
} from "@/lib/agents/queries";
import { useT } from "@/lib/i18n";

/**
 * How much this digital employee has worked, this week and this month: its runs and the time they took.
 *
 * No money here. What a run cost is not known for every model a person can connect, and part of a bill
 * shown as the whole would mislead.
 */
export function AgentUsageSection({ agentId }: { agentId: string }) {
  const t = useT();
  const usage = useQuery(agentUsageQueryOptions(agentId));

  if (usage.isPending) return null;
  if (usage.error) {
    // Not an alert: nothing the person did failed, and the rest of the page is whole.
    return (
      <p className="px-1 text-xs text-muted-foreground">
        {t("Could not load how much this digital employee worked.")}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <UsageItem label={t("Work this week")} period={usage.data.week} />
      <UsageItem label={t("Work this month")} period={usage.data.month} />
      <p className="px-1 text-xs text-muted-foreground">
        {t(
          "For everyone who works with it. One task with several steps can count as several runs. Phone and voice calls are not counted.",
        )}
      </p>
    </div>
  );
}

function UsageItem({
  label,
  period,
}: {
  label: string;
  period: AgentUsagePeriod;
}) {
  const t = useT();
  const minutes = Math.round(period.workingSeconds / 60);
  const hours = Math.floor(minutes / 60);
  const time =
    minutes < 1
      ? t("less than 1 min")
      : hours < 1
        ? t("{minutes} min", { minutes })
        : t("{hours} h {minutes} min", { hours, minutes: minutes % 60 });
  // A run that began last week and went on into this one is time without a start.
  const idle = period.runs === 0 && period.workingSeconds === 0;
  return (
    <Item variant="muted">
      <ItemContent>
        <ItemTitle>{label}</ItemTitle>
      </ItemContent>
      <ItemActions>
        <span className="text-sm text-muted-foreground tabular-nums">
          {idle
            ? t("None yet")
            : `${
                period.runs === 1
                  ? t("1 run")
                  : t("{count} runs", { count: period.runs })
              } · ${time}`}
        </span>
      </ItemActions>
    </Item>
  );
}
