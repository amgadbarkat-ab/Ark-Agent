import { tNow } from "@/lib/i18n";
import type { ConfigurationChange } from "../../../../shared/configuration-changes";

/** Which setting a "Configuration changed" row is about, in words. One for each name there is. */
const CONFIGURATION_CHANGE_LABELS: Record<ConfigurationChange, string> = {
  instructions_saved: tNow("A person's own instructions: saved"),
  instructions_cleared: tNow("A person's own instructions: cleared"),
  own_browser_switched_on: tNow("Own browser: switched on"),
  own_browser_switched_off: tNow("Own browser: switched off"),
  own_browser_chosen: tNow("Own browser: given to a digital employee"),
  own_browser_released: tNow("Own browser: taken from a digital employee"),
  own_browser_stopped: tNow("Own browser: stopped"),
  own_browser_remote_allowed: tNow(
    "Own browser from another computer: allowed",
  ),
  own_browser_remote_refused: tNow(
    "Own browser from another computer: refused",
  ),
  host_folder_granted: tNow("Folder on this computer: access given"),
  host_folder_revoked: tNow("Folder on this computer: access taken away"),
  host_access_stopped: tNow("Folders on this computer: all access stopped"),
  // Nothing was set: a digital employee used, or tried to use, a folder it may have been given.
  host_access_tool_call: tNow("Folder on this computer: used by an employee"),
  mcp_server_added: tNow("App: added"),
  mcp_server_removed: tNow("App: removed"),
  grants_not_advertised: tNow("App: no longer offers a tool that was given"),
  unlisted_tools_advertised: tNow("App: offers tools not reviewed yet"),
  tool_call_outcome_set: tNow("Tool: what happens when it is used"),
  plugin_granted: tNow("Tool or skill: given to a digital employee"),
  plugin_revoked: tNow("Tool or skill: taken from a digital employee"),
  skill_installed: tNow("Skill: installed"),
  skill_uninstalled: tNow("Skill: removed"),
};

/** What was asked of a folder, and what became of it. */
const HOST_ACCESS_WORDS: Record<string, string> = {
  list_folders: tNow("list the folders"),
  list_files: tNow("list files"),
  read_file: tNow("read a file"),
  write_file: tNow("write a file"),
  run_command: tNow("run a command"),
  requested: tNow("asked"),
  succeeded: tNow("done"),
  refused: tNow("refused"),
  failed: tNow("failed"),
  stopped: tNow("stopped"),
};

const TOOL_OUTCOME_WORDS: Record<string, string> = {
  allow: tNow("done without asking"),
  ask: tNow("asks a person first"),
  refuse: tNow("refused"),
  default: tNow("back to the default"),
};

/** The setting, and what it was set to where that is not a secret. */
export function configurationChangeOf(
  payload: Record<string, unknown>,
): string[] {
  if (typeof payload.change !== "string") return [];
  // A row from a version with a name this one does not know still says which setting it was.
  const name =
    CONFIGURATION_CHANGE_LABELS[payload.change as ConfigurationChange] ??
    payload.change;
  if (payload.change === "host_access_tool_call") {
    return [
      name,
      [payload.operation, payload.outcome]
        .filter((word): word is string => typeof word === "string")
        .map((word) => HOST_ACCESS_WORDS[word] ?? word)
        .join(": "),
    ];
  }
  if (
    payload.change === "tool_call_outcome_set" &&
    typeof payload.outcome === "string"
  ) {
    return [name, TOOL_OUTCOME_WORDS[payload.outcome] ?? payload.outcome];
  }
  return [name];
}
