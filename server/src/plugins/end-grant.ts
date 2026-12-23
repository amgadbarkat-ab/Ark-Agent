/**
 * Ending a person's grant at the vendor, not only here (v0.1.79).
 *
 * Google ends EVERYTHING one app may do for one person when it is shown any of that person's tokens:
 * showing it the Drive token also ends Gmail. So the store asks only when no other connection of theirs
 * through the same app stays.
 */
const TIMEOUT_MS = 10_000;

/** The catalogue's revocation addresses that take a token alone. Notion's wants a client as well. */
const TAKES_A_TOKEN = new Set(["https://oauth2.googleapis.com/revoke"]);

export const canEndGrant = (revokeUrl: string | undefined): boolean =>
  revokeUrl !== undefined && TAKES_A_TOKEN.has(revokeUrl);

/**
 * Whether the vendor says the grant is over. False when it could not be reached or would not: the
 * caller still stops holding the token, and records that the vendor has not ended it. Never throws, and
 * never says anything of the token.
 */
export async function endGrantOverHttp(input: {
  revokeUrl: string;
  refreshToken: string;
}): Promise<boolean> {
  try {
    const response = await fetch(input.revokeUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: input.refreshToken }),
      // A token goes to the reviewed address and nowhere an answer names.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.ok) return true;
    if (response.status !== 400) return false;
    // Over already: withdrawn by the person at Google, or by their other token a moment ago.
    const refusal = (await response.json().catch(() => null)) as {
      error?: unknown;
    } | null;
    return refusal?.error === "invalid_token";
  } catch {
    return false;
  }
}
