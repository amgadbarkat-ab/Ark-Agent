import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { SupportNotice } from "../components/settings/support-notice";
import { firstGate } from "../lib/auth/gates";
import {
  currentUserQueryOptions,
  needsOnboarding,
  needsTerms,
} from "../lib/auth/queries";
import { CopilotProvider } from "../lib/copilot/provider";
import { AppHotkeys } from "../lib/hotkeys/app-hotkeys";
import { teamMeQueryOptions } from "../lib/team/queries";
import { handOverOnce } from "../lib/trial/import-folder";
import { activationQueryOptions, trialKeys } from "../lib/trial/queries";

export const Route = createFileRoute("/_authed")({
  beforeLoad: async ({ context, location }) => {
    const user = await context.queryClient.ensureQueryData(
      currentUserQueryOptions(),
    );
    if (!user) {
      throw redirect({ to: "/sign" });
    }
    /*
     * A signed trial file BlackArk staff left in the desktop's import folder (Eurodiagnosi, 18 Dec
     * 2026): handed to the server now, with this administrator's session, before the steps below
     * read whether this install is activated. The trial file activates it, so Activate is not
     * shown for nothing. Once per page load; outside the desktop it does nothing.
     */
    if (user.role === "admin" && (await handOverOnce()) > 0) {
      // Everything about the trial and the activation is read again, from the server.
      context.queryClient.removeQueries({ queryKey: trialKeys.all });
    }
    /*
     * The steps before anything else opens, in order (lib/auth/gates.ts): the terms, onboarding, a
     * staff sub-profile's own password, and activation on a desktop install. Only the FIRST
     * unfinished one is a destination, and its own screen is left alone: checked one by one, two
     * unfinished steps sent a person between their screens for ever ("Too many redirects").
     *
     * - Terms first: nobody is walked through the product, or let into it, on terms they have not
     *   accepted.
     * - Onboarding: here rather than in `_app`, so admin and settings are behind the same gate.
     * - A staff sub-profile's first sign-in (Amgad, 24 Nov 2026): they choose their own password.
     *   Null where there is no team; an error is not a reason to lock out.
     * - Activation (#109, v0.1.42): on a desktop install, nothing opens without a trial activation
     *   code, a paid licence key or the trial setup file. Null means the server has nothing to gate;
     *   an error reading it is not a reason to lock somebody out, and the server refuses runs anyway.
     */
    const gate = await firstGate({
      "/accept-terms": () => needsTerms(user),
      "/onboarding": () => needsOnboarding(user),
      "/new-password": async () => {
        const me = await context.queryClient
          .ensureQueryData(teamMeQueryOptions())
          .catch(() => null);
        return me?.mustChangePassword === true;
      },
      "/activate": async () => {
        const activation = await context.queryClient
          .ensureQueryData(activationQueryOptions())
          .catch(() => null);
        return activation !== null && !activation.allowed;
      },
    });
    if (gate && location.pathname !== gate) {
      throw redirect({ to: gate });
    }
  },
  // Mounted INSIDE the authed boundary, not at the root: the runtime endpoint requires a session, so
  // a provider above the sign-in gate would open a run for a visitor who has not signed in yet.
  component: () => (
    <CopilotProvider>
      <AppHotkeys />
      <Outlet />
      <SupportNotice />
    </CopilotProvider>
  ),
});
