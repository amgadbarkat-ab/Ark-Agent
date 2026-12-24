import type { BrowserContext } from "playwright";
import { isPrivateDestination } from "./own-browser";

/**
 * Refuse every request a browser makes to a private address, whatever asked for it.
 *
 * The server refuses a private address when an employee asks to open one, but that check sees only
 * the address it was handed. A link click, a redirect from a public page, a form posting to the
 * router and an image pointed at a printer all leave the browser without asking the server, which is
 * how a prompt-injected page would send an employee onto the office network (device control, finding
 * 1). So the rule is applied here as well, to every request of the whole context: a window a page
 * opens is covered from its first request rather than from the moment it is noticed.
 *
 * Used for the person's own browser always, and for the sandbox browser when the deployment says
 * browsing the private range is closed (`COMPUTER_BLOCK_PRIVATE_NETWORK`, which the desktop sets).
 */
export async function refusePrivateRequests(
  context: BrowserContext,
  /** Names the log line, so a refusal says which browser it happened in. */
  type: string,
): Promise<void> {
  await context.route("**/*", (route) => {
    const url = route.request().url();
    if (isPrivateDestination(url)) {
      // The host only: a path can carry a token.
      console.info(JSON.stringify({ type, host: new URL(url).host }));
      return route.abort("blockedbyclient");
    }
    return route.continue();
  });
}

/**
 * The browser's own proxy settings, sending private destinations nowhere.
 *
 * `refusePrivateRequests` cannot catch a redirect: Playwright hands a route only the first address
 * of a redirect chain, and the hops after it go straight out (measured on 29 October 2026: a public
 * address answering 302 to `http://192.168.1.1/admin` reached the router address with the route in
 * place). A proxy auto-config script is asked by the browser's network stack for every request,
 * every redirect hop included, so it is where the rule has to live as well. It also resolves names,
 * which the route cannot: a public-looking name that resolves to the office network is caught here.
 *
 * A private destination is sent to a proxy that cannot exist (`0.0.0.0:9`), so it fails at once with
 * ERR_PROXY_CONNECTION_FAILED and nothing leaves. Everything else goes direct.
 *
 * This computer's own addresses and the link-local ones are refused when the browser looks a host up:
 * `--host-resolver-rules` finds nothing for them, and the request fails with ERR_NAME_NOT_RESOLVED.
 *
 * Not combined with a per-Bot egress proxy: the two settings replace each other, and a deployment
 * that routes a Bot through its own proxy enforces its network rules there (see egress.ts).
 */
export function refusePrivateNetworkArgs(): string[] {
  const script = privateNetworkScript();
  return [
    `--proxy-pac-url=data:application/x-ns-proxy-autoconfig;base64,${Buffer.from(script).toString("base64")}`,
    // Calls a page sets up follow the same block. Both spellings, because the full browser and the
    // headless one read different ones.
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--webrtc-ip-handling-policy=disable_non_proxied_udp",
    `--host-resolver-rules=${THIS_COMPUTER.map((host) => `MAP ${host} ~NOTFOUND`).join(",")}`,
  ];
}

/**
 * The script itself. Every address a name has is looked at, IPv6 ones too, and one private address
 * among them is enough: which of them the browser would connect to is not the script's to know.
 */
export function privateNetworkScript(): string {
  return `var NOWHERE = "PROXY 0.0.0.0:9";
var RANGES = [
  ["0.0.0.0", "255.0.0.0"], ["10.0.0.0", "255.0.0.0"], ["127.0.0.0", "255.0.0.0"],
  ["169.254.0.0", "255.255.0.0"], ["172.16.0.0", "255.240.0.0"], ["192.168.0.0", "255.255.0.0"],
  ["100.64.0.0", "255.192.0.0"], ["192.0.0.0", "255.255.255.0"], ["198.18.0.0", "255.254.0.0"],
  ["224.0.0.0", "224.0.0.0"]
];
function private4(ip) {
  for (var i = 0; i < RANGES.length; i++) {
    if (isInNet(ip, RANGES[i][0], RANGES[i][1])) return true;
  }
  return false;
}
function private6(ip) {
  if (ip === "::" || /^::1$/.test(ip) || /^(f[cd]|fe[89ab])[0-9a-f]*:/.test(ip)) return true;
  if (ip.indexOf("::ffff:") === 0) return true;
  if (ip.indexOf("64:ff9b::") !== 0) return false;
  var rest = ip.substring(9);
  if (rest.indexOf(".") >= 0) return private4(rest);
  var parts = rest.split(":");
  var low = parseInt(parts[parts.length - 1] || "0", 16);
  var high = parts.length > 1 ? parseInt(parts[parts.length - 2] || "0", 16) : 0;
  return private4([high >> 8, high & 255, low >> 8, low & 255].join("."));
}
function FindProxyForURL(url, host) {
  var name = host.toLowerCase().replace(/^\\[|\\]$/g, "").replace(/[.]$/, "");
  if (name === "localhost" || shExpMatch(name, "*.localhost") || shExpMatch(name, "*.local") ||
      shExpMatch(name, "*.internal") || name === "metadata.goog") return NOWHERE;
  if (name.indexOf(":") >= 0) return private6(name) ? NOWHERE : "DIRECT";
  if (/^[0-9]+[.][0-9]+[.][0-9]+[.][0-9]+$/.test(name)) return private4(name) ? NOWHERE : "DIRECT";
  var all = [dnsResolve(name) || ""];
  if (typeof dnsResolveEx === "function") all = all.concat((dnsResolveEx(name) || "").split(";"));
  for (var i = 0; i < all.length; i++) {
    var ip = all[i].toLowerCase();
    if (ip && (ip.indexOf(":") >= 0 ? private6(ip) : private4(ip))) return NOWHERE;
  }
  return "DIRECT";
}`;
}

/**
 * This computer and the link-local range, as Chromium's host patterns: no brackets around IPv6, and
 * a colon in each of its patterns so none of them matches a name.
 */
const THIS_COMPUTER = [
  "localhost",
  "localhost.",
  "*.localhost",
  "*.localhost.",
  // Windows' own name for the same thing.
  "loopback",
  "127.*.*.*",
  "169.254.*.*",
  "::1",
  "::ffff:7f*:*",
  "::ffff:a9fe:*",
  "fe8*:*",
  "fe9*:*",
  "fea*:*",
  "feb*:*",
];

/** Whether the deployment has closed the private range to its employees' browsers. */
export function privateNetworkBlocked(
  env: Record<string, string | undefined>,
): boolean {
  const raw = env.COMPUTER_BLOCK_PRIVATE_NETWORK?.trim();
  if (!raw || raw === "false") return false;
  if (raw === "true") return true;
  throw new Error(
    `COMPUTER_BLOCK_PRIVATE_NETWORK must be true or false, not ${JSON.stringify(raw)}.`,
  );
}
