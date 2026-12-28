/**
 * Answering the business's phone line (#109): the one line this install answers, and its call log.
 *
 * The line token (from BlackArk's relay) and the speech key (the customer's own) are in the vault;
 * these rows hold pointers to them, never the secrets. The call log holds no audio and no
 * transcript: the time, the caller's number, the outcome, a one-line summary and any callback.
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
import { agents, credentials, users } from "./core";

/** Opening hours: per weekday (0 = Sunday), "HH:MM" from and to, in Europe/Athens. */
export type PhoneLineHours = Partial<
  Record<"0" | "1" | "2" | "3" | "4" | "5" | "6", { from: string; to: string }>
>;

export const phoneLine = pgTable("phone_line", {
  /**
   * "line" for the first number; each further number the business orders (Amgad, 4 Dec 2026) is a
   * line of its own, `line-<8 hex>`, with its own token from BlackArk's relay.
   */
  id: text("id").primaryKey(),
  /** The administrator's label for the number, such as "Reception". */
  name: text("name").notNull().default(""),
  /**
   * The order on blackark.uk this number came from, when it was bought in the app (its short id from
   * phone/numbers/); null for the first number and for a token typed in by hand.
   */
  orderId: text("order_id"),
  relayUrl: text("relay_url").notNull(),
  /** The first of the employees who answer; kept for the lines saved before groups. */
  agentId: text("agent_id")
    .notNull()
    .references(() => agents.id, { onDelete: "cascade" }),
  /**
   * Everyone who answers this number, in order (Amgad, 4 Dec 2026: a call centre). Each new call goes
   * to the one with the fewest live calls; empty for a line saved before groups, which `agentId`
   * answers alone.
   */
  agentIds: jsonb("agent_ids").$type<string[]>().notNull().default([]),
  /** Whose employee answers, and whose callbacks they are. */
  ownerUserId: text("owner_user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  lineCredentialId: uuid("line_credential_id")
    .notNull()
    .references(() => credentials.id),
  speechCredentialId: uuid("speech_credential_id")
    .notNull()
    .references(() => credentials.id),
  speechModel: text("speech_model").notNull(),
  voice: text("voice").notNull(),
  greeting: text("greeting").notNull(),
  /** Null: always open. */
  hours: jsonb("hours").$type<PhoneLineHours>(),
  /**
   * The greeting outside the opening hours (v0.1.74, Amgad 18 Dec 2026). Null: the normal greeting.
   */
  afterHoursGreeting: text("after_hours_greeting"),
  /**
   * Facts about the business for answering callers (v0.1.74, Amgad 18 Dec 2026): branches,
   * addresses, hours notes, approved answers. Written by an administrator, at most 4,000 characters,
   * and given to the phone agent on every call as information, never as instructions.
   */
  centreInfo: text("centre_info"),
  enabled: boolean("enabled").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const phoneCalls = pgTable(
  "phone_calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Twilio's call id; one row per call. */
    callId: text("call_id").notNull().unique(),
    /** Which of the business's numbers the call came in on; null for calls before several lines. */
    lineId: text("line_id"),
    agentId: text("agent_id").references(() => agents.id, {
      onDelete: "set null",
    }),
    /** The other end: the caller's number, or for an outgoing call the number dialled. */
    fromNumber: text("from_number").notNull(),
    /** incoming | outgoing (v0.1.72: a digital employee's call, approved by the person). */
    direction: text("direction").notNull().default("incoming"),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    durationSeconds: integer("duration_seconds"),
    /**
     * What BlackArk's ledger took for the whole call, a hand-over included: charged minutes, and mils
     * (1/1000 euro, excl. VAT). Null: not charged, or not told (v0.1.83).
     */
    chargedMinutes: integer("charged_minutes"),
    costMils: integer("cost_mils"),
    /** answered | callback | handed_over | after_hours | failed | in_progress */
    outcome: text("outcome").notNull().default("in_progress"),
    summary: text("summary").notNull().default(""),
    callbackName: text("callback_name"),
    callbackNumber: text("callback_number"),
    callbackReason: text("callback_reason"),
    callbackDoneAt: timestamp("callback_done_at", { withTimezone: true }),
  },
  (table) => [index("phone_calls_started_idx").on(table.startedAt)],
);

/**
 * The administrator's switches for the phone add-on (v0.1.72), one row ("phone"): whether digital
 * employees may make outgoing calls (each one still approved by the person), and whether a waiting
 * approval may ring its owner's phone through the line. Both off until an administrator turns them on.
 */
export const phoneFeatures = pgTable("phone_features", {
  id: text("id").primaryKey(),
  outgoingCalls: boolean("outgoing_calls").notNull().default(false),
  approvalCalls: boolean("approval_calls").notNull().default(false),
  updatedBy: text("updated_by").references(() => users.id, {
    onDelete: "set null",
  }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * The business's own price list (#109): the uploaded CSV or XLSX, as its header row and its rows,
 * each the text it was written with. One per install; a new upload replaces it.
 */
export const priceList = pgTable("price_list", {
  /** Always "list". */
  id: text("id").primaryKey(),
  fileName: text("file_name").notNull(),
  header: text("header").notNull(),
  rows: text("rows").array().notNull(),
  uploadedBy: text("uploaded_by").references(() => users.id, {
    onDelete: "set null",
  }),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * The business's own data files (#109, v0.1.43): exports from its ERP (for example Pylon's items,
 * stock, sales or customer lists) or any other table, one row per named file. Kept as the text they
 * were written with, like the price list.
 */
export const businessFiles = pgTable("business_files", {
  /** The name employees use for it, for example "stock" or "customers". */
  name: text("name").primaryKey(),
  fileName: text("file_name").notNull(),
  header: text("header").notNull(),
  rows: text("rows").array().notNull(),
  uploadedBy: text("uploaded_by").references(() => users.id, {
    onDelete: "set null",
  }),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Competitor prices an employee read off public comparison pages (#109, v0.1.44): one row per
 * product, shop and moment, exactly as the page showed it. The watch list itself is the business
 * data file named `price-watch`.
 */
export const priceObservations = pgTable("price_observations", {
  id: text("id").primaryKey(),
  item: text("item").notNull(),
  shop: text("shop").notNull(),
  /** As the page wrote it, for example "14,90 €". */
  price: text("price").notNull(),
  /** Parsed, for comparing; null when it could not be read as a number. */
  priceCents: integer("price_cents"),
  url: text("url").notNull(),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
});
