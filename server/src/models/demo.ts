/**
 * BlackArk's own demo computers, the only installs that may use a demo-only model provider (Amgad,
 * 5 Dec 2026; see `demoOnly` in shared/model-providers.ts). Set `ARK_DEMO_INSTALL=1` on those
 * computers alone; a customer's install never has it.
 */
export function demoInstall(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.ARK_DEMO_INSTALL === "1";
}
