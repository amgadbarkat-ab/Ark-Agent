import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { PageEmpty, PageShell } from "@/components/layout/page-shell";
import { TrainingForm } from "@/components/training/training-form";
import { TrainingPreview } from "@/components/training/training-preview";
import { TrainingRequests } from "@/components/training/training-requests";
import { useT } from "@/lib/i18n";
import { trainingQueryOptions } from "@/lib/training/queries";

export const Route = createFileRoute("/_authed/_app/training")({
  /** The request being read, so Back returns to the form. */
  validateSearch: z.object({ request: z.uuid().optional() }),
  component: TrainingScreen,
});

/**
 * "Train your agents" (Amgad, 19 Dec 2026): choose who and what for, read everything that would be
 * sent, then agree and pay on BlackArk's page. The server decides who may; anyone else sees why not.
 */
export function TrainingScreen() {
  const t = useT();
  const { request: reading } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { data, isPending } = useQuery(trainingQueryOptions());
  const open = data?.requests.find(
    (one) => one.id === reading && one.order === null && one.status !== "sent",
  );
  const running = data?.requests.some(
    (one) => one.order && one.order.status !== "ended",
  );
  return (
    <PageShell
      backButton={{ label: t("Digital Team"), linkProps: { to: "/agents" } }}
      description={t(
        "BlackArk's development team trains your digital employees towards a goal you set. You read everything before it is sent, and nothing is sent before you pay.",
      )}
      title={t("Train your agents")}
    >
      {isPending ? null : !data?.available ? (
        <PageEmpty>{t("Training is not available here.")}</PageEmpty>
      ) : open ? (
        <TrainingPreview
          agents={open.agents.length}
          onClose={() => navigate({ search: {} })}
          requestId={open.id}
          tiers={data.tiers}
        />
      ) : (
        <>
          {data.error ? (
            <p className="mt-6 text-destructive text-sm" role="alert">
              {t(data.error)}
            </p>
          ) : null}
          <TrainingRequests
            onOpen={(request) => navigate({ search: { request } })}
            requests={data.requests}
          />
          {running || data.tiers.length === 0 ? null : (
            <TrainingForm
              onPrepared={(request) => navigate({ search: { request } })}
              tiers={data.tiers}
            />
          )}
        </>
      )}
    </PageShell>
  );
}
