import { useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { NeedHelp, OpeningHero } from "@/components/auth/opening";
import {
  PasswordSignIn,
  type SignInMode,
} from "@/components/auth/password-sign-in";
import { ProviderLogo } from "@/components/auth/provider-logo";
import { useTheme } from "@/components/theme-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segments } from "@/components/ui/segments";
import { Separator } from "@/components/ui/separator";
import {
  providerName,
  signInWith,
  signInWithEmailDomain,
} from "@/lib/auth/client";
import { deploymentCapabilitiesQueryOptions } from "@/lib/deployment/queries";
import { appConfig } from "@/lib/generated/application-config";
import { tNow, txNow, useT } from "@/lib/i18n";
import { openSystemBrowser } from "@/lib/native/listener";
import { beginNativeSignIn, NATIVE_PROVIDERS } from "@/lib/native/sign-in";
import { isIosApp } from "@/lib/store-app";
import {
  type AuthProviderId,
  authProvidersQueryOptions,
  currentUserQueryOptions,
} from "../lib/auth/queries";

export const Route = createFileRoute("/sign")({
  // Set when the iOS app was opened with an answer from the system browser that did not work.
  validateSearch: (search: Record<string, unknown>): { native?: "failed" } =>
    search.native === "failed" ? { native: "failed" } : {},
  beforeLoad: async ({ context }) => {
    const user = await context.queryClient.ensureQueryData(
      currentUserQueryOptions(),
    );
    if (user) {
      throw redirect({ to: "/" });
    }
    // Loaded here so the screen paints with its buttons rather than painting empty and then
    // growing them, which reads as "no providers" for exactly as long as the request takes.
    await context.queryClient.ensureQueryData(authProvidersQueryOptions());
  },
  component: SignScreen,
});

function SignScreen() {
  const t = useT();
  // Which provider is being opened, rather than whether one is: with three buttons, a single
  // boolean would put "Opening…" on all of them.
  const [opening, setOpening] = useState<AuthProviderId | "sso" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data: options } = useQuery(authProvidersQueryOptions());
  const search = Route.useSearch();
  /*
   * Inside the iOS app sign-in happens in the system browser, because Google refuses an embedded web
   * view (lib/native/sign-in.ts). Only the providers that page can start are offered there, and the
   * company-address form is not: both need a way back into the app that does not exist for them yet.
   */
  const inIosApp = isIosApp();
  const capabilities = useQuery({
    ...deploymentCapabilitiesQueryOptions(),
    enabled: inIosApp,
  });
  const appUrlScheme = capabilities.data?.appUrlScheme ?? null;
  const allProviders = options?.providers ?? [];
  const providers = inIosApp
    ? allProviders.filter((provider) =>
        (NATIVE_PROVIDERS as readonly string[]).includes(provider),
      )
    : allProviders;
  const showCompanySignIn = Boolean(options?.sso) && !inIosApp;
  const [email, setEmail] = useState("");
  const { choice, choose } = useTheme();
  const [mode, setMode] = useState<SignInMode>("sign-in");

  /**
   * Sign in through whichever identity provider covers this address.
   *
   * No password is asked for and none is checked here: only the part after the @ is used, to decide
   * which registered provider to hand somebody to.
   */
  async function handleDomainSignIn(submission: React.FormEvent) {
    submission.preventDefault();
    setError(null);
    setOpening("sso");

    try {
      await signInWithEmailDomain(email);
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : tNow("No identity provider is registered for that address."),
      );
      setOpening(null);
    }
  }

  async function handleSignIn(provider: AuthProviderId) {
    setError(null);
    setOpening(provider);

    try {
      if (inIosApp) {
        if (
          !appUrlScheme ||
          !(NATIVE_PROVIDERS as readonly string[]).includes(provider)
        ) {
          throw new Error(tNow("Signing in is not set up in this app yet."));
        }
        await beginNativeSignIn({
          provider: provider as (typeof NATIVE_PROVIDERS)[number],
          scheme: appUrlScheme,
          origin: window.location.origin,
          open: openSystemBrowser,
        });
        // The browser is open over this screen. Coming back to it, the buttons work again.
        setOpening(null);
        return;
      }
      await signInWith(provider);
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : tNow("Could not start {providerName} sign-in.", {
              providerName: providerName(provider),
            }),
      );
      setOpening(null);
    }
  }

  return (
    <main className="op-page op-signin">
      <span className="op-ambient" />
      <div className="op-theme">
        <span className="sr-only" id="sign-appearance">
          {t("Appearance")}
        </span>
        <Segments
          labelledBy="sign-appearance"
          onChange={choose}
          options={[
            { value: "system", label: t("System") },
            { value: "light", label: t("Light") },
            { value: "dark", label: t("Dark") },
          ]}
          value={choice}
        />
      </div>
      <div className="op-side">
        <OpeningHero />
        <p className="op-slogan">{t("Trained for the role")}</p>
      </div>
      <div className="op-card op-form">
        <header>
          <p className="op-eyebrow">
            {mode === "make"
              ? t("Your first account")
              : mode === "reset"
                ? t("Account access")
                : t("Welcome back")}
          </p>
          <h1 className="op-title">
            {mode === "reset"
              ? t("Forgot your password?")
              : t("Sign in to {product}", {
                  product: appConfig.brand.productName,
                })}
          </h1>
          {/* The other two say what they are for in the form itself. */}
          {mode === "sign-in" ? (
            <p className="op-lede">
              {t("Open your workspace and meet your digital team.")}
            </p>
          ) : null}
        </header>
        <div className="op-fields">
          {options?.password ? (
            <div className={providers.length > 0 ? "mb-6" : undefined}>
              <PasswordSignIn onMode={setMode} />
            </div>
          ) : null}
          {providers.length > 0 ? (
            <div className="flex flex-col gap-2">
              {providers.map((provider) => (
                /*
                 * Every provider gets the same button, and it is the light-themed outline one
                 * rather than the app's filled primary. Google's guidelines require their button be
                 * at least as prominent as any other sign-in option and specify its fill and
                 * stroke, so making one provider the loud one would break that for the others. The
                 * same size and weight throughout is also the honest presentation: a deployment
                 * that configured three has three, and none of them is the recommended one.
                 */
                <Button
                  className="h-10 w-full justify-start gap-3 px-3 tracking-tight"
                  disabled={opening !== null}
                  key={provider}
                  onClick={() => handleSignIn(provider)}
                  size="lg"
                  variant="outline"
                >
                  <ProviderLogo provider={provider} />
                  {/* Centred against the button, not against the space left of the mark. */}
                  <span className="flex-1 text-center">
                    {opening === provider
                      ? t("Opening {value1}…", {
                          value1: providerName(provider),
                        })
                      : t("Continue with {value1}", {
                          value1: providerName(provider),
                        })}
                  </span>
                  {/* Balances the mark so the label sits in the middle of the button. */}
                  <span aria-hidden="true" className="size-[18px]" />
                </Button>
              ))}
            </div>
          ) : showCompanySignIn || options?.password ? null : (
            <p className="text-center text-sm text-muted-foreground">
              {inIosApp
                ? t(
                    "Signing in with this account type is not available in the app.",
                  )
                : t("No sign-in provider is configured for this deployment.")}
            </p>
          )}
          {/*
           * The way in for a company that runs its own identity provider.
           *
           * Below the buttons, because a deployment with both has more people arriving through the
           * buttons: the registered providers are for the companies whose IdP was added by hand.
           */}
          {showCompanySignIn ? (
            <form className="mt-3" onSubmit={handleDomainSignIn}>
              {providers.length > 0 ? (
                <div className="mb-3 flex items-center gap-3">
                  <Separator className="flex-1" />
                  <span className="text-muted-foreground text-xs">
                    {t("or")}
                  </span>
                  <Separator className="flex-1" />
                </div>
              ) : null}
              <Input
                autoComplete="email"
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@company.com"
                required
                type="email"
                value={email}
              />
              <Button
                className="mt-2 h-10 w-full tracking-tight"
                disabled={opening !== null || email.trim().length === 0}
                size="lg"
                type="submit"
                variant="outline"
              >
                {opening === "sso"
                  ? tNow("Opening…")
                  : t("Continue with your company account")}
              </Button>
            </form>
          ) : null}
          {error ? (
            <p className="mt-3 text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : search.native === "failed" ? (
            <p className="mt-3 text-sm text-destructive" role="alert">
              {t("Signing in did not finish. Please try again.")}
            </p>
          ) : null}
        </div>
        {/*
         * Where the terms and the privacy notice are, before anyone signs up. Acceptance is asked for
         * after sign-in (the terms screen), by an act of ticking; this is the notice that it will be.
         */}
        <footer>
          <p className="op-quiet">
            {txNow(
              "By continuing you will be asked to agree to the {terms}. How we handle your data is in the {privacy}.",
              {
                terms: <a href="/terms">{t("terms of service")}</a>,
                privacy: <a href="/privacy">{t("privacy notice")}</a>,
              },
            )}
          </p>
          <NeedHelp />
        </footer>
      </div>
    </main>
  );
}
