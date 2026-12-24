/**
 * Signing in to Microsoft Graph as an app (client credentials), never as a person. Shared by the Control
 * Board, which reads and answers the support mailbox (control-board/mail.ts), and the check-in Worker,
 * which sends blackark.uk's own emails (checkin-worker/mail.ts). Each has an app of its own, with its own
 * settings and its own limits in Exchange.
 */

/** The Worker's log line names only the error's name, so it is set: never a message, never a secret. */
export class GraphError extends Error {
  override name = "GraphError";
}

export type GraphApp = {
  tenantId: string;
  clientId: string;
  clientSecret: string;
};

export const LOGIN = "https://login.microsoftonline.com";
export const GRAPH = "https://graph.microsoft.com/v1.0";

/** The few characters a Graph tenant id or GUID may hold; anything else is refused before a request. */
const SAFE_TENANT = /^[A-Za-z0-9.-]{1,100}$/;

/** An app-only token for Graph, and for how many seconds it is good. */
export async function graphSignIn(
  app: GraphApp,
  options: {
    fetch?: (input: string, init?: RequestInit) => Promise<Response>;
    /** The tenant setting's own name, for the error. */
    tenantSetting?: string;
    signal?: AbortSignal;
  } = {},
): Promise<{ token: string; seconds: number }> {
  if (!SAFE_TENANT.test(app.tenantId))
    throw new GraphError(
      `${options.tenantSetting ?? "MS_TENANT_ID"} is not a tenant id`,
    );
  const call = options.fetch ?? ((input, init) => fetch(input, init));
  const response = await call(`${LOGIN}/${app.tenantId}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: app.clientId,
      client_secret: app.clientSecret,
      scope: "https://graph.microsoft.com/.default",
      grant_type: "client_credentials",
    }).toString(),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const json = (await response.json().catch(() => null)) as {
    access_token?: unknown;
    expires_in?: unknown;
  } | null;
  if (!response.ok || typeof json?.access_token !== "string")
    // The answer can name the app or tenant; only the status is passed on.
    throw new GraphError(`sign-in refused (HTTP ${response.status})`);
  const seconds = Number(json.expires_in);
  return {
    token: json.access_token,
    seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 0,
  };
}

/** The token alone, for a run that signs in once and keeps nothing (the board's Cron Trigger). */
export async function graphToken(
  app: GraphApp,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  return (await graphSignIn(app, { fetch: (url, init) => fetcher(url, init) }))
    .token;
}
