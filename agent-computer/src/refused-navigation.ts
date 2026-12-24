import type { BrowserContext, Page, Request } from "playwright";
import { isPrivateDestination } from "./own-browser";

/**
 * What became of a page that was sent to a private address.
 *
 * `private-network.ts` refuses the request, and all the browser shows for it is an error page, the
 * same one a site that is down gives. An employee that followed a link then could not say why it
 * read nothing, and the administrator's record said only that the click was allowed. So each page's
 * last refusal is remembered here, and the answer to the action, read or snapshot that meets it says
 * so by name. The host only: a path can carry a token.
 *
 * No Playwright at run time, so the rule for what counts as a refusal is tested without a browser.
 */
export type Refusal = {
  /** The host the page was sent to. */
  host: string;
  /** True the first time it is told, which is the time the server writes it down. */
  first: boolean;
};

type PageState = {
  pending: Set<Request>;
  refused?: { host: string; told: boolean };
};

const states = new WeakMap<Page, PageState>();
/** What windows still opening are waiting for, by browser: they have no page to be counted under. */
const opening = new WeakMap<BrowserContext, Set<Request>>();

function stateOf(page: Page): PageState {
  const existing = states.get(page);
  if (existing) return existing;
  const created: PageState = { pending: new Set() };
  states.set(page, created);
  return created;
}

/**
 * The host of a request that failed because its address is private, or null when it failed for any
 * other reason, a site that is down included.
 *
 * `script` says whether this browser runs the private-network proxy script. Then the only proxy it
 * can fail to reach is the one that does not exist, which is where the script sends private
 * addresses, whatever name led to them. Without the script a proxy failure is the deployment's own.
 */
export function refusedHost(
  url: string,
  errorText: string,
  script: boolean,
): string | null {
  const refused = /ERR_(PROXY|TUNNEL)_CONNECTION_FAILED/.test(errorText)
    ? script
    : /ERR_(BLOCKED_BY_CLIENT|NAME_NOT_RESOLVED)/.test(errorText) &&
      isPrivateDestination(url);
  if (!refused) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/** The page a request is taking somewhere, when it is the page itself and not a frame or an image. */
function pageOf(request: Request): Page | null {
  if (!request.isNavigationRequest()) return null;
  try {
    const frame = request.frame();
    return frame.parentFrame() ? null : frame.page();
  } catch {
    // A window that is still opening has no page yet.
    return null;
  }
}

/** Whether a request has a frame to belong to yet; a window that is still opening has none. */
function hasFrame(request: Request): boolean {
  try {
    return Boolean(request.frame());
  } catch {
    return false;
  }
}

/** Follow every page of a context, so a refusal is known whatever sent the page there. */
export function watchNavigations(
  context: BrowserContext,
  options: { script: boolean },
): void {
  const windows = new Set<Request>();
  opening.set(context, windows);
  context.on("request", (request) => {
    if (!request.isNavigationRequest()) return;
    const page = pageOf(request);
    if (page) stateOf(page).pending.add(request);
    else if (!hasFrame(request)) windows.add(request);
  });
  context.on("response", (response) => {
    windows.delete(response.request());
    const page = pageOf(response.request());
    if (!page) return;
    const state = stateOf(page);
    state.pending.delete(response.request());
    // It went somewhere after all, so what was refused before is no longer what the page shows.
    state.refused = undefined;
  });
  context.on("requestfailed", (request) => {
    const settle = (tries: number) => {
      const page = pageOf(request);
      if (!page) {
        // The window it opened may not have its page yet; a moment later it does.
        if (request.isNavigationRequest() && !hasFrame(request) && tries > 0) {
          setTimeout(() => settle(tries - 1), 50);
        } else {
          windows.delete(request);
        }
        return;
      }
      windows.delete(request);
      const state = stateOf(page);
      state.pending.delete(request);
      const host = refusedHost(
        request.url(),
        request.failure()?.errorText ?? "",
        options.script,
      );
      if (host) state.refused = { host, told: false };
    };
    settle(20);
  });
}

/** The refusal these pages are showing, if any, marked as told. */
export function refusalOn(pages: readonly Page[]): Refusal | null {
  for (const page of pages) {
    const refused = states.get(page)?.refused;
    if (!refused) continue;
    // Gone back or moved on since it was told: the page no longer shows it.
    if (refused.told && !page.url().startsWith("chrome-error:")) continue;
    const first = !refused.told;
    refused.told = true;
    return { host: refused.host, first };
  }
  return null;
}

/** How long an action waits to see whether it sent the page somewhere, and then for the answer. */
const STARTS_WITHIN_MS = 150;
const ANSWERS_WITHIN_MS = 3_000;

/**
 * The refusal an action led to, if it led to one.
 *
 * A click returns before the page it leads to is answered, so this waits for that, briefly: a page
 * that is merely slow is not a refusal, and the next read says what became of it. `pages` is asked
 * each time, because a link can open a window that was not there when the click was made.
 */
export async function refusalAfterAction(
  pages: () => Promise<readonly Page[]>,
): Promise<Refusal | null> {
  const started = Date.now();
  for (;;) {
    const now = await pages();
    const refusal = refusalOn(now);
    if (refusal?.first) return refusal;
    const waited = Date.now() - started;
    const pending = now.some(
      (page) =>
        states.get(page)?.pending.size || opening.get(page.context())?.size,
    );
    if (waited >= (pending ? ANSWERS_WITHIN_MS : STARTS_WITHIN_MS)) return null;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** What an employee reads in place of the browser's own error page. */
export function refusalText(refusal: Refusal): string {
  return `blocked: private network address (${refusal.host}). Nothing was opened there. The person's own network is closed to this browser, so do not look for another way to it.`;
}
