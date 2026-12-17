/** Every address under /checkin/, as the PHP's folders were (index.php in each). */
import type { Handler } from "./ctx";
import { admin } from "./routes/admin";
import { buy } from "./routes/buy";
import { buyLink } from "./routes/buy-link";
import { checkin } from "./routes/checkin";
import { exportRoute } from "./routes/export";
import { keyPage } from "./routes/key";
import { numbers } from "./routes/numbers";
import { phone } from "./routes/phone";
import { renew } from "./routes/renew";
import { stripeWebhook } from "./routes/stripe";

export const routes: Record<string, Handler> = {
  "": checkin,
  admin,
  buy,
  "buy/link": buyLink,
  export: exportRoute,
  key: keyPage,
  phone,
  "phone/numbers": numbers,
  renew,
  stripe: stripeWebhook,
};
