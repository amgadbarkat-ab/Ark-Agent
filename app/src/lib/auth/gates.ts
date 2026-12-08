/**
 * The steps somebody finishes after signing in, before anything else opens.
 *
 * In this order: accept the terms, finish onboarding, choose their own password (a staff
 * sub-profile's first sign-in), and activate the install (a desktop with no trial or licence).
 *
 * ONE PLACE TO GO. The signed-in guard sends a person to the first unfinished step and nowhere
 * else, and leaves them there. Each step used to be checked on its own, skipping only its own
 * screen, so with two unfinished the screens sent the person between them for ever (Amgad, 8 Dec
 * 2026: a reinstall with its files removed needed the terms and activation both; the terms screen
 * sent him to Activate and Activate sent him back, "Too many redirects", and before that a Sign in
 * button that seemed to do nothing).
 */
export const GATE_ORDER = [
  "/accept-terms",
  "/onboarding",
  "/new-password",
  "/activate",
] as const;

export type Gate = (typeof GATE_ORDER)[number];

/**
 * The first unfinished step, or null when all are done.
 *
 * Asked in order and lazily: a later check (which may be a request) is not made while an earlier
 * step is still unfinished.
 */
export async function firstGate(
  unfinished: Record<Gate, () => boolean | Promise<boolean>>,
): Promise<Gate | null> {
  for (const gate of GATE_ORDER) {
    if (await unfinished[gate]()) return gate;
  }
  return null;
}
