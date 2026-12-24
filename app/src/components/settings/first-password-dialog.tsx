import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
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
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { sentenceNow, tNow, useT } from "@/lib/i18n";
import { setFirstPasswordMutationOptions } from "@/lib/team/mutations";
import type { TeamMember } from "@/lib/team/queries";
import { queryClient } from "@/query-client";

/** A new first password for a staff member who cannot get in, as the one they were added with. */
export function FirstPasswordDialog({
  member,
  onClose,
}: {
  member: TeamMember;
  /** `done` when it was set. */
  onClose: (done: boolean) => void;
}) {
  const t = useT();
  const set = useMutation(setFirstPasswordMutationOptions(queryClient));
  const [password, setPassword] = useState("");

  function save(event: React.FormEvent) {
    event.preventDefault();
    set.mutate(
      { userId: member.userId, password },
      { onSuccess: () => onClose(true) },
    );
  }

  return (
    <Dialog onOpenChange={(open) => (open ? null : onClose(false))} open>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {tNow("A new first password for {name}", { name: member.name })}
          </DialogTitle>
          <DialogDescription>
            {t(
              "For somebody who cannot get in. When you save it, they are signed out everywhere. At their next sign-in they read that you set it, and choose their own. Their chats and digital employees stay.",
            )}
          </DialogDescription>
        </DialogHeader>
        <form className="contents" onSubmit={save}>
          <DialogBody className="flex flex-col gap-3">
            <p className="text-sm">
              {t(
                "You will know this password: until they choose their own, you could sign in as them with it.",
              )}
            </p>
            <Field>
              <FieldLabel htmlFor="new-first-password">
                {t("First password (they choose their own at first sign-in)")}
              </FieldLabel>
              <Input
                autoComplete="new-password"
                id="new-first-password"
                maxLength={128}
                minLength={10}
                onChange={(event) => setPassword(event.target.value)}
                required
                type="password"
                value={password}
              />
            </Field>
            {set.error ? (
              <p className="text-sm text-destructive" role="alert">
                {sentenceNow(set.error.message)}
              </p>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button
              onClick={() => onClose(false)}
              type="button"
              variant="outline"
            >
              {t("Cancel")}
            </Button>
            <Button disabled={set.isPending} type="submit">
              {t("Save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
