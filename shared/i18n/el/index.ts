/**
 * Every Greek text, by area. Keys are the English exactly as it is written in the code; see
 * ../translate.ts. One file per area keeps the review sheet readable and the merges small.
 */
import { EL_ACTIVATION } from "./activation";
import { EL_ADMIN } from "./admin";
import { EL_ADMIN2 } from "./admin2";
import { EL_BUILTIN_TOOLS } from "./builtin-tools";
import { EL_BUSINESS } from "./business";
import { EL_CHAT_SUMMARY } from "./chat-summary";
import { EL_COMMON } from "./common";
import { EL_COMPONENTS } from "./components";
import { EL_DAILY } from "./daily";
import { EL_DESKTOP } from "./desktop";
import { EL_MESSAGES } from "./messages";
import { EL_MORE } from "./more";
import { EL_PACKAGE } from "./package";
import { EL_PHONE_ESTIMATOR } from "./phone-estimator";
import { EL_PHONE_LINE } from "./phone-line";
import { EL_PRIVATE_SERVER } from "./private-server";
import { EL_SCREENS } from "./screens";
import { EL_SCREENS2 } from "./screens2";
import { EL_SCREENS3 } from "./screens3";
import { EL_SERVER } from "./server";
import { EL_SERVER_COUNTS } from "./server-counts";
import { EL_SERVER_LABELS } from "./server-labels";
import { EL_SUPPORT } from "./support";
import { EL_TEAM } from "./team";
import { EL_TRAINING } from "./training";
import { EL_TRIAL } from "./trial";
import { EL_VOICE_SETTINGS } from "./voice-settings";

export const EL: Readonly<Record<string, string>> = {
  ...EL_COMMON,
  ...EL_DAILY,
  ...EL_COMPONENTS,
  ...EL_SCREENS,
  ...EL_ADMIN,
  ...EL_MESSAGES,
  ...EL_MORE,
  ...EL_SCREENS2,
  ...EL_SCREENS3,
  ...EL_ADMIN2,
  ...EL_SERVER,
  ...EL_SERVER_COUNTS,
  ...EL_SERVER_LABELS,
  ...EL_DESKTOP,
  ...EL_PACKAGE,
  ...EL_TRIAL,
  ...EL_TRAINING,
  ...EL_PHONE_LINE,
  ...EL_PHONE_ESTIMATOR,
  ...EL_BUILTIN_TOOLS,
  ...EL_ACTIVATION,
  ...EL_BUSINESS,
  ...EL_SUPPORT,
  ...EL_PRIVATE_SERVER,
  ...EL_CHAT_SUMMARY,
  ...EL_TEAM,
  ...EL_VOICE_SETTINGS,
};
