/** Every address under /checkin/, as the PHP's folders were (index.php in each). */
import type { Handler } from "./ctx";
import { admin } from "./routes/admin";
import { auditCopy } from "./routes/audit-copy";
import { board } from "./routes/board";
import { buy } from "./routes/buy";
import { buyLink } from "./routes/buy-link";
import { chat } from "./routes/chat";
import { checkin } from "./routes/checkin";
import { exportRoute } from "./routes/export";
import { keyPage } from "./routes/key";
import { numbers } from "./routes/numbers";
import { password } from "./routes/password";
import { phone } from "./routes/phone";
import { priority } from "./routes/priority";
import { renew } from "./routes/renew";
import { replies } from "./routes/replies";
import { servers } from "./routes/servers";
import { stripeWebhook } from "./routes/stripe";
import { support } from "./routes/support";
import { team } from "./routes/team";
import { training } from "./routes/training";
import { trial } from "./routes/trial";

export const routes: Record<string, Handler> = {
  "": checkin,
  admin,
  "audit-copy": auditCopy,
  board,
  buy,
  "buy/link": buyLink,
  export: exportRoute,
  key: keyPage,
  password,
  phone,
  "phone/numbers": numbers,
  servers,
  support,
  "support/priority": priority,
  "support/replies": replies,
  "support/chat": chat,
  team,
  training,
  trial,
  renew,
  stripe: stripeWebhook,
};
