/** Every address under /checkin/, as the PHP's folders were (index.php in each). */
import type { Handler } from "./ctx";
import { admin } from "./routes/admin";
import { checkin } from "./routes/checkin";

export const routes: Record<string, Handler> = {
  "": checkin,
  admin,
};
