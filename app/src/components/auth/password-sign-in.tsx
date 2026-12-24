import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { PasswordInput } from "@/components/auth/password-input";
import { PasswordReset } from "@/components/auth/password-reset";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth/client";
import { authKeys, takeSignInNotice } from "@/lib/auth/queries";
import { setupSecretHeaders } from "@/lib/auth/setup-secret";
import { tryClient } from "@/lib/client";
import { sentenceNow, useT } from "@/lib/i18n";
import { teamKeys } from "@/lib/team/queries";
import { activationQueryOptions } from "@/lib/trial/queries";
import { queryClient } from "@/query-client";

/** What the form is for: an account that is there, the very first one, or a password that is lost. */
export type SignInMode = "sign-in" | "make" | "reset";

/**
 * Signing in as yourself, on every computer (Amgad, 24 Nov 2026): the company's administrator and each
 * staff sub-profile have their own email and password. On a fresh ArkAgent, the first person makes
 * the administrator's account here.
 */
export function PasswordSignIn({
  onMode,
}: {
  /** Told which of the three forms is showing, for the heading of the page around it. */
  onMode?: (mode: SignInMode) => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const setup = useQuery({
    queryKey: ["team", "setup"],
    queryFn: async (): Promise<boolean> => {
      const response = await tryClient("/api/team/setup").catch(() => null);
      if (response?.status !== 200) return false;
      return ((await response.json()) as { needed: boolean }).needed;
    },
  });
  const [notice] = useState(() => sentenceNow(takeSignInNotice()));
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(notice);
  const [resetting, setResetting] = useState(false);
  /** A new password was just set with a code. */
  const [reset, setReset] = useState(false);

  const making = setup.data === true;
  const mode = making ? "make" : resetting ? "reset" : "sign-in";
  useEffect(() => onMode?.(mode), [mode, onMode]);

  async function signIn() {
    const result = await authClient.signIn
      .email({ email, password })
      .catch(() => null);
    if (!result) {
      setError(t("Signing in did not work. Try again."));
      return;
    }
    if (result.error) {
      // Locked after wrong passwords, or a sub-profile that may not sign in yet: said as it is.
      if (result.error.status === 429)
        setError(
          result.error.message?.includes("still being checked")
            ? sentenceNow(result.error.message)
            : t("Too many wrong passwords. Try again in 15 minutes."),
        );
      else if (result.error.status === 403 && result.error.message)
        setError(sentenceNow(result.error.message));
      else setError(t("That email and password do not match."));
      return;
    }
    /*
     * Somebody else from here on: what was read before signing in is dropped, not just marked old.
     * The signed-in guard reads these with `ensureQueryData`, which takes a cached answer as it finds
     * it, stale or not, and nothing on this screen watches them, so marking them old refetched
     * nothing: the guard read "nobody" again and sent the person back here (Amgad, 8 Dec 2026: the
     * Sign in button seemed to do nothing until ArkAgent was restarted).
     */
    queryClient.removeQueries({ queryKey: authKeys.currentUser() });
    queryClient.removeQueries({ queryKey: teamKeys.me });
    queryClient.removeQueries({ queryKey: activationQueryOptions().queryKey });
    await navigate({ to: "/" });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setReset(false);
    if (making && password !== again) {
      setError(t("The two passwords are not the same."));
      return;
    }
    setBusy(true);
    try {
      if (making) {
        const response = await tryClient("/api/team/setup", {
          method: "POST",
          body: { name, email, password },
          headers: setupSecretHeaders(),
        });
        if (response.status !== 201) {
          const body = (await response.json().catch(() => null)) as {
            error?: string;
          } | null;
          /*
           * DT Lab, 2 Dec 2026: an ArkAgent reinstalled over its engine's surviving database already
           * has its administrator. Asked again, the server says so, and the screen becomes signing
           * in instead of a form that can only be refused.
           */
          if (
            response.status === 409 &&
            (await setup.refetch()).data === false
          ) {
            setAgain("");
            setError(
              t(
                "This ArkAgent already has its administrator. Sign in with the administrator's email and password.",
              ),
            );
            return;
          }
          setError(
            body?.error
              ? sentenceNow(body.error)
              : t("The account could not be made."),
          );
          return;
        }
        // Made: a sign-in that fails after this is retried as a sign-in, never as a second set-up.
        queryClient.setQueryData(["team", "setup"], false);
      }
      await signIn();
    } finally {
      setBusy(false);
    }
  }

  if (setup.isPending) return null;
  if (resetting && !making)
    return (
      <PasswordReset
        email={email}
        onBack={() => setResetting(false)}
        onDone={(address) => {
          setEmail(address);
          setPassword("");
          setError(null);
          setReset(true);
          setResetting(false);
        }}
      />
    );
  return (
    <form className="flex w-full flex-col gap-3" onSubmit={submit}>
      {making ? (
        <p className="text-sm text-muted-foreground">
          {t(
            "Make the administrator's account for this ArkAgent. The administrator adds the rest of the team later.",
          )}
        </p>
      ) : null}
      {making ? (
        <Field>
          <FieldLabel htmlFor="team-name">{t("Your name")}</FieldLabel>
          <Input
            autoComplete="name"
            id="team-name"
            onChange={(event) => setName(event.target.value)}
            required
            value={name}
          />
        </Field>
      ) : null}
      <Field>
        <FieldLabel htmlFor="team-email">{t("Email")}</FieldLabel>
        <Input
          autoComplete="email"
          id="team-email"
          onChange={(event) => setEmail(event.target.value)}
          required
          type="email"
          value={email}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="team-password">{t("Password")}</FieldLabel>
        <PasswordInput
          autoComplete={making ? "new-password" : "current-password"}
          id="team-password"
          minLength={making ? 10 : undefined}
          onChange={(event) => setPassword(event.target.value)}
          required
          value={password}
        />
      </Field>
      {making ? (
        <Field>
          <FieldLabel htmlFor="team-password-again">
            {t("The password again")}
          </FieldLabel>
          <PasswordInput
            autoComplete="new-password"
            id="team-password-again"
            minLength={10}
            onChange={(event) => setAgain(event.target.value)}
            required
            value={again}
          />
        </Field>
      ) : null}
      {reset ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t("Your new password is set. Sign in with it.")}
        </p>
      ) : null}
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <Button
        className="op-button op-glint mt-1 w-full"
        disabled={busy}
        type="submit"
      >
        {making ? t("Make the account and sign in") : t("Sign in")}
      </Button>
      {making ? null : (
        <Button
          className="op-link self-center"
          disabled={busy}
          onClick={() => {
            setReset(false);
            setResetting(true);
          }}
          type="button"
          variant="ghost"
        >
          {t("Reset password")}
        </Button>
      )}
    </form>
  );
}
