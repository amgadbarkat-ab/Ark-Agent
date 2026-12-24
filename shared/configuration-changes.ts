/**
 * Every setting a `configuration.changed` row can be about.
 *
 * One list for the server that writes the row and the screen that reads it, so a row cannot be
 * written without naming what changed and a new one cannot be added without words for it. Names
 * only: what a setting was changed to is on the row where that is not a secret, and never otherwise.
 */
export const CONFIGURATION_CHANGES = [
  "instructions_saved",
  "instructions_cleared",
  "own_browser_switched_on",
  "own_browser_switched_off",
  "own_browser_chosen",
  "own_browser_released",
  "own_browser_stopped",
  "own_browser_remote_allowed",
  "own_browser_remote_refused",
  "host_folder_granted",
  "host_folder_revoked",
  "host_access_stopped",
  "host_access_tool_call",
  "mcp_server_added",
  "mcp_server_removed",
  "grants_not_advertised",
  "unlisted_tools_advertised",
  "tool_call_outcome_set",
  "plugin_granted",
  "plugin_revoked",
  "skill_installed",
  "skill_uninstalled",
] as const;

export type ConfigurationChange = (typeof CONFIGURATION_CHANGES)[number];
