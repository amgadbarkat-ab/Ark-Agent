import { useMutation } from "@tanstack/react-query";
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
import { useT } from "@/lib/i18n";
import {
  type EndedAccount,
  endAccountMutationOptions,
} from "@/lib/plugins/mutations";
import { queryClient } from "@/query-client";

/**
 * Asks before a person's own account is disconnected, because it reaches further than this page: Google
 * ends all that ArkAgent may do for that person, on every computer where they use it.
 */
export function EndAccountDialog({
  name,
  onEnded,
  onOpenChange,
  open,
  serverId,
  vendor,
}: {
  /** "Gmail" */
  name: string;
  onEnded: (ended: EndedAccount) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  serverId: string;
  /** "Google" */
  vendor: string;
}) {
  const t = useT();
  const end = useMutation({
    ...endAccountMutationOptions(queryClient),
    onSuccess: (ended) => {
      onOpenChange(false);
      onEnded(ended);
    },
  });
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t("Disconnect your {name} account", { name })}
          </DialogTitle>
          <DialogDescription>
            {t(
              "Your digital employees can no longer use {name} as you. To use it again, you sign in at {vendor} again.",
              { name, vendor },
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="mt-4 flex flex-col gap-2 text-sm">
          {vendor === "Google" ? (
            <p>
              {t(
                "The access also ends at Google. If you use ArkAgent on another computer with the same Google account, Gmail and Google Drive stop there too, and you connect them there again.",
              )}
            </p>
          ) : null}
          {end.error ? (
            <p className="text-destructive" role="alert">
              {end.error.message}
            </p>
          ) : null}
        </DialogBody>
        <DialogFooter className="mt-4">
          <Button
            onClick={() => onOpenChange(false)}
            size="sm"
            type="button"
            variant="outline"
          >
            {t("Cancel")}
          </Button>
          <Button
            disabled={end.isPending}
            onClick={() => end.mutate(serverId)}
            size="sm"
            type="button"
            variant="destructive"
          >
            {end.isPending ? t("Disconnecting…") : t("Disconnect")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What the person is told afterwards: what happened at the vendor, never more than is known. */
export function endedSentence(ended: EndedAccount): string {
  return ended.atVendor === "ended"
    ? "Disconnected here and at {vendor}."
    : ended.atVendor === "shared"
      ? "Disconnected here. {vendor} keeps the permission, because your other {vendor} connection uses the same one. It ends there when you disconnect that one too."
      : "Disconnected here. {vendor} was not told, so also remove ArkAgent in your {vendor} account, under the apps with access to it.";
}
