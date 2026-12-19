import { tryClient } from "@/lib/client";

/**
 * A signed trial file waiting in the desktop's import folder, handed to the server with the signed-in
 * administrator's own session (Eurodiagnosi, 18 Dec 2026).
 *
 * WHY. BlackArk staff drop the customer's `.arktrial` into `<app config>/import/` during the set-up
 * session (v0.1.50). The desktop used to send it to the server itself, with no session. Since
 * sign-in per person (v0.1.54) the server answers that with 401, so the file never went in, on any
 * install. Only a signed-in administrator may give the server a trial profile, so the app does it,
 * once an administrator is signed in, and tells the desktop what the server said: the desktop moves
 * the file to `imported/` or `refused/`, or leaves it for next time, and writes its log line.
 *
 * The server checks BlackArk's signature exactly as for any other import. This only carries the file.
 * Nothing shows on screen: the customer did not start this (the import folder's own rule).
 */

type Invoke = (command: string, args?: unknown) => Promise<unknown>;
type Post = (text: string) => Promise<{ status: number; answer: string }>;

const WAITING = "plugin:ark-trial|waiting_trial_files";
const ANSWERED = "plugin:ark-trial|trial_file_answered";

/** The desktop's command bridge, when the app runs inside ArkAgent Desktop. */
function desktopInvoke(): Invoke | undefined {
  if (typeof window === "undefined") return undefined;
  const invoke = (
    window as unknown as { __TAURI_INTERNALS__?: { invoke?: Invoke } }
  ).__TAURI_INTERNALS__?.invoke;
  return typeof invoke === "function" ? invoke : undefined;
}

/** The server's own trial import, with this person's session. */
const postToServer: Post = async (text) => {
  const response = await tryClient("/api/trial/profile", {
    method: "POST",
    body: { text },
  });
  return { status: response.status, answer: await response.text() };
};

/**
 * Hands every waiting file to the server and reports each answer to the desktop. Returns how many
 * the server took. Never throws: outside the desktop, or in a desktop without the command, it does
 * nothing, and a file the server could not be reached for stays where it is (status 0).
 */
export async function handOverWaitingTrialFiles(
  options: { invoke?: Invoke; post?: Post } = {},
): Promise<number> {
  const invoke = "invoke" in options ? options.invoke : desktopInvoke();
  const post = options.post ?? postToServer;
  if (!invoke) return 0;
  let waiting: unknown;
  try {
    waiting = await invoke(WAITING);
  } catch {
    return 0; // A desktop older than this command: nothing to hand over from here.
  }
  if (!Array.isArray(waiting)) return 0;
  let imported = 0;
  for (const item of waiting) {
    const { file, text } = (item ?? {}) as { file?: unknown; text?: unknown };
    if (typeof file !== "string" || typeof text !== "string") continue;
    let result = { status: 0, answer: "" };
    try {
      result = await post(text);
    } catch {
      // Not reached: status 0, and the desktop leaves the file for next time.
    }
    if (result.status >= 200 && result.status < 300) imported++;
    try {
      await invoke(ANSWERED, { file, ...result });
    } catch {
      // The desktop could not record it; the server's own audit has the import.
    }
  }
  return imported;
}

/** Once per page load: the first time an administrator is known to be signed in. */
let handedOver: Promise<number> | null = null;
export function handOverOnce(): Promise<number> {
  handedOver ??= handOverWaitingTrialFiles();
  return handedOver;
}
