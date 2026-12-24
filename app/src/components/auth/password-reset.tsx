import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { PasswordInput } from "@/components/auth/password-input";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  askPasswordCodeMutationOptions,
  setNewPasswordMutationOptions,
} from "@/lib/auth/mutations";
import { useLanguage, useT } from "@/lib/i18n";

/**
 * "Reset password" on the sign-in page (v0.1.80): a verification code to the registered email, then
 * the code with a new password. It never says whether an address is registered, because the server
 * does not. Shown in place of the sign-in form, on this computer and on staff computers alike.
 */
export function PasswordReset(props: {
  /** What was typed in the sign-in form. */
  email: string;
  onBack: () => void;
  onDone: (email: string) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const ask = useMutation(askPasswordCodeMutationOptions());
  const set = useMutation(setNewPasswordMutationOptions());
  const [email, setEmail] = useState(props.email);
  const [request, setRequest] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const busy = ask.isPending || set.isPending;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (request !== null && password !== again) {
      setError(t("The two passwords are not the same."));
      return;
    }
    try {
      if (request === null) {
        setRequest(await ask.mutateAsync({ email, language }));
        return;
      }
      props.onDone(await set.mutateAsync({ request, email, code, password }));
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  return (
    <form className="flex w-full flex-col gap-3" onSubmit={submit}>
      {request === null ? (
        <>
          <p className="text-sm text-muted-foreground">
            {t(
              "Write your registered email: the one you sign in with. We send a verification code there.",
            )}
          </p>
          <Field>
            <FieldLabel htmlFor="reset-email">{t("Email")}</FieldLabel>
            <Input
              autoComplete="email"
              id="reset-email"
              onChange={(event) => setEmail(event.target.value)}
              required
              type="email"
              value={email}
            />
          </Field>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground" role="status">
            {t(
              "If {email} is registered in this ArkAgent, a code is on its way to it. The code works for 10 minutes.",
              { email },
            )}
          </p>
          <Field>
            <FieldLabel htmlFor="reset-code">
              {t("Code from the email")}
            </FieldLabel>
            <Input
              autoComplete="one-time-code"
              id="reset-code"
              inputMode="numeric"
              onChange={(event) => setCode(event.target.value)}
              required
              value={code}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="reset-password">
              {t("Your new password (at least 10 characters)")}
            </FieldLabel>
            <PasswordInput
              autoComplete="new-password"
              id="reset-password"
              maxLength={128}
              minLength={10}
              onChange={(event) => setPassword(event.target.value)}
              required
              value={password}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="reset-password-again">
              {t("The password again")}
            </FieldLabel>
            <PasswordInput
              autoComplete="new-password"
              id="reset-password-again"
              maxLength={128}
              onChange={(event) => setAgain(event.target.value)}
              required
              value={again}
            />
          </Field>
        </>
      )}
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <Button className="op-button mt-1 w-full" disabled={busy} type="submit">
        {request === null ? t("Send the code") : t("Set the new password")}
      </Button>
      {request === null ? null : (
        <Button
          disabled={busy}
          onClick={() => {
            setError(null);
            setCode("");
            setRequest(null);
          }}
          type="button"
          className="op-link self-center"
          variant="ghost"
        >
          {t("Send a new code")}
        </Button>
      )}
      <Button
        disabled={busy}
        onClick={props.onBack}
        type="button"
        className="op-link self-center"
        variant="ghost"
      >
        {t("Back to sign in")}
      </Button>
      <p className="text-xs text-muted-foreground">
        {t(
          "The administrator resets the password in the ArkAgent window on the main computer.",
        )}{" "}
        {t(
          "No email after a few minutes? Look in your spam folder. If you cannot open that mailbox, ask your administrator. If you are the administrator, write to support@blackark.uk.",
        )}
      </p>
    </form>
  );
}
