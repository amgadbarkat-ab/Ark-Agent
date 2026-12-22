/**
 * Links to other websites, opened in the person's own browser when this page is inside ArkAgent Desktop.
 *
 * In an ordinary browser a link with `target="_blank"` just works. Inside the desktop window it does
 * nothing: the window is a web view with one page in it, and a request for a second window has nowhere
 * to go. "Get a key" on the Models screen, and every other link to somebody else's site, looked dead.
 *
 * The window can ask the desktop to open an address in the default browser, and nothing else: the
 * permission the desktop grants this page names that one command and web addresses only. In a browser
 * there is no desktop to ask, so this does nothing and the link behaves as it always did.
 */

type Opener = (
  command: string,
  args: { url: string },
) => Promise<unknown> | undefined;

function desktopOpener(): Opener | null {
  if (typeof window === "undefined") return null;
  const internals = (window as unknown as { __TAURI_INTERNALS__?: unknown })
    .__TAURI_INTERNALS__ as { invoke?: Opener } | undefined;
  return typeof internals?.invoke === "function" ? internals.invoke : null;
}

/** The address a click on this should open elsewhere, or null when the page should handle it. */
export function externalAddress(
  anchor: HTMLAnchorElement,
  here: string,
): string | null {
  let url: URL;
  try {
    url = new URL(anchor.href, here);
  } catch {
    return null;
  }
  // Only the web. `mailto:`, `tel:` and in-app addresses are not for another browser.
  if (url.protocol !== "https:") return null;
  return url.origin === new URL(here).origin ? null : url.toString();
}

/**
 * Opens a web address in the person's own browser when this page is inside ArkAgent Desktop, and says
 * whether it did. False in an ordinary browser, where the caller navigates as it always has.
 *
 * For a vendor's consent screen above all (desk #83). Google refuses to show its sign-in inside an
 * embedded web view, and a consent completed in the person's browser comes back to this computer's
 * own server just the same: the callback is sessionless and carries its own sealed state.
 */
export function openInBrowser(address: string): boolean {
  const open = desktopOpener();
  if (!open) return false;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  void open("plugin:opener|open_url", { url: url.toString() });
  return true;
}

/** A page of BlackArk's, in the person's own browser: the desktop's opener, or a new tab. */
export function openPage(address: string): void {
  if (!openInBrowser(address))
    window.open(address, "_blank", "noopener,noreferrer");
}

export function installExternalLinks(): void {
  if (typeof document === "undefined") return;
  // The capture phase, so a link inside a dialog or a menu that stops the click from bubbling still counts.
  document.addEventListener(
    "click",
    (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const anchor = (event.target as Element | null)?.closest?.("a[href]");
      if (!anchor) return;
      const address = externalAddress(
        anchor as HTMLAnchorElement,
        window.location.href,
      );
      const open = desktopOpener();
      if (!address || !open) return;
      event.preventDefault();
      void open("plugin:opener|open_url", { url: address });
    },
    true,
  );
}
