/**
 * "Train your agents" (Amgad, 19 Dec 2026): one request to BlackArk's development team, from the
 * administrator's form to the package being sent. `package` is exactly what the administrator read and
 * exactly what is sent; it is emptied once BlackArk has it.
 */
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./core";

export const trainingRequests = pgTable(
  "training_requests",
  {
    /** Goes with the order to BlackArk's payment page, so a payment finds its package. */
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** `prepared` (read here only), `ordered` (sent to the payment page) or `sent` (BlackArk has it). */
    status: text("status").notNull().default("prepared"),
    goal: text("goal").notNull(),
    months: integer("months").notNull(),
    includeChats: boolean("include_chats").notNull(),
    /** The chosen employees' names, for the list; what is sent is in `package`. */
    agentNames: jsonb("agent_names").$type<string[]>().notNull(),
    package: text("package"),
    bytes: integer("bytes").notNull(),
    sha256: text("sha256").notNull(),
    /** When the administrator agreed to it being sent, and to which wording. */
    agreedAt: timestamp("agreed_at", { withTimezone: true }),
    agreedVersion: text("agreed_version"),
    /** Cancels it at BlackArk, which holds only its hash. Never shown. */
    cancelSecret: text("cancel_secret").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("training_requests_user_idx").on(table.userId)],
);
