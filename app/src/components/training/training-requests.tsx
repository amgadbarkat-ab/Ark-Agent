import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { PageRows, PageSection } from "@/components/layout/page-shell";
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
  ItemTitle,
} from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import { useT } from "@/lib/i18n";
import { cancelTrainingMutationOptions } from "@/lib/training/mutations";
import type { TrainingRequest } from "@/lib/training/queries";
import { queryClient } from "@/query-client";
import { requestState } from "./request-state";

/** This administrator's requests: what stands where, and how to go on with one or end it. */
export function TrainingRequests({
  requests,
  onOpen,
}: {
  requests: TrainingRequest[];
  onOpen: (requestId: string) => void;
}) {
  const t = useT();
  const cancel = useMutation(cancelTrainingMutationOptions(queryClient));
  const [ending, setEnding] = useState<string | null>(null);
  if (requests.length === 0) return null;
  return (
    <PageSection title={t("Your training")}>
      <PageRows>
        {requests.map((one, index) => (
          <div key={one.id}>
            <Item size="sm">
              <ItemContent>
                <ItemTitle>{one.agents.join(", ")}</ItemTitle>
                <ItemDescription className="line-clamp-none">
                  {requestState(t, one)}
                </ItemDescription>
                <ItemDescription>{one.goal}</ItemDescription>
              </ItemContent>
              <ItemActions>
                {one.order === null && one.status !== "sent" ? (
                  <Button
                    onClick={() => onOpen(one.id)}
                    size="sm"
                    variant="outline"
                  >
                    {t("Open")}
                  </Button>
                ) : null}
                {one.order?.status === "active" ? (
                  <Button
                    onClick={() => setEnding(one.id)}
                    size="sm"
                    variant="ghost"
                  >
                    {t("Cancel training")}
                  </Button>
                ) : null}
              </ItemActions>
            </Item>
            {index !== requests.length - 1 && <Separator />}
          </div>
        ))}
      </PageRows>
      <Dialog
        onOpenChange={(open) => {
          if (!open) setEnding(null);
        }}
        open={ending !== null}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Cancel the training?")}</DialogTitle>
            <DialogDescription>
              {t(
                "BlackArk works on it until the end of the month you paid for. Nothing more is charged. What you sent is deleted 1 week later.",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="mt-4">
            {cancel.error ? (
              <p className="text-destructive text-sm" role="alert">
                {cancel.error.message}
              </p>
            ) : null}
          </DialogBody>
          <DialogFooter className="mt-4">
            <Button onClick={() => setEnding(null)} size="sm" variant="ghost">
              {t("Keep it")}
            </Button>
            <Button
              disabled={cancel.isPending}
              onClick={() => {
                if (ending)
                  cancel.mutate(ending, { onSuccess: () => setEnding(null) });
              }}
              size="sm"
              variant="destructive"
            >
              {cancel.isPending ? t("Cancelling…") : t("Cancel training")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageSection>
  );
}
