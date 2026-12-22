import { IconArrowRight } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import { AbstractAvatar } from "@/components/agents/abstract-avatar";
import { Button } from "@/components/ui/button";
import type { AgentProfile } from "@/lib/agents/queries";
import { sentenceNow, useT } from "@/lib/i18n";

export function AgentCard({
  agent,
  appearance = "compact",
}: {
  agent: AgentProfile;
  appearance?: "compact" | "artwork";
}) {
  const t = useT();
  if (appearance === "artwork") {
    return (
      <div className="flex h-[180px] w-[144px] flex-col overflow-hidden rounded-[18px] border border-border bg-card">
        <div
          aria-hidden="true"
          className="relative h-[83px] shrink-0 overflow-hidden"
        >
          <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
            <AbstractAvatar
              name={agent.name}
              image={agent.avatarImage}
              size={168}
            />
          </span>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-1 px-3 py-2.5">
          <span className="line-clamp-1 text-[13px] font-[670]">
            {agent.name}
          </span>
          <span className="line-clamp-3 text-[11.5px] font-[470] leading-[1.35] text-muted-foreground">
            {sentenceNow(agent.roleDescription)}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex h-[160px] w-full min-w-0 flex-col gap-2 overflow-hidden rounded-2xl border border-border bg-card p-3">
      <div aria-hidden="true" className="mb-1 flex shrink-0">
        <AbstractAvatar name={agent.name} image={agent.avatarImage} size={28} />
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <span
          className="line-clamp-1 break-words text-sm font-medium leading-5"
          title={agent.name}
        >
          {agent.name}
          {agent.primary ? (
            <span className="ml-1.5 rounded-full border border-border px-1.5 py-px align-middle text-[10px] font-normal text-muted-foreground">
              {t("Primary")}
            </span>
          ) : null}
        </span>
        <span className="line-clamp-2 break-words text-xs leading-4 text-muted-foreground">
          {sentenceNow(agent.roleDescription)}
        </span>
      </div>
      <div className="mt-auto flex shrink-0 items-center justify-between pt-2">
        {/* Extend the details link across the card without nesting interactive elements. */}
        <Button
          variant="ghost"
          size="xs"
          aria-label={t("View details for {name}", { name: agent.name })}
          className="-ml-2 text-muted-foreground after:absolute after:inset-0"
          render={<Link to="/agents" search={{ agent: agent.id }} />}
        >
          {t("Details")}
        </Button>
        <IconArrowRight
          aria-hidden="true"
          className="size-4 text-muted-foreground"
          stroke={1.5}
        />
      </div>
    </div>
  );
}
