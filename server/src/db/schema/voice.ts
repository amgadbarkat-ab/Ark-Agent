import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import type { VoiceTranscriptEntry } from "../../../../shared/voice-session";
import { channels, users } from "./core";
import { jsonb } from "./json";

/** Spoken conversations are durable even when no agent/tool run was needed. */
export const voiceSessions = pgTable(
  "voice_sessions",
  {
    id: text("id").primaryKey(),
    channelId: text("channel_id")
      .notNull()
      .references(() => channels.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    anchorMessageId: text("anchor_message_id"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }).notNull(),
    durationSeconds: integer("duration_seconds").notNull(),
    transcript: jsonb("transcript")
      .$type<{ entries: VoiceTranscriptEntry[] }>()
      .notNull(),
    summary: text("summary"),
    summaryStatus: text("summary_status")
      .$type<"ready" | "failed">()
      .notNull()
      .default("failed"),
  },
  (table) => [
    index("voice_sessions_channel_started_idx").on(
      table.channelId,
      table.startedAt,
      table.id,
    ),
    check("voice_sessions_duration_check", sql`${table.durationSeconds} >= 0`),
    check(
      "voice_sessions_summary_check",
      sql`(${table.summaryStatus} = 'ready' AND ${table.summary} IS NOT NULL) OR (${table.summaryStatus} = 'failed' AND ${table.summary} IS NULL)`,
    ),
  ],
);

/**
 * Live voice, switched on in Settings by an administrator (v0.1.72). One row or none, keyed
 * "deployment"; none is off. The deployment's VOICE_* variables, when set, win over this row.
 *
 * The key is one of two things: an administrator's existing model connection to the provider
 * (`connectionUserId` and `connectionId`; the key stays in `model_connections`, sealed), or a key
 * entered here, sealed with KEY_ENCRYPTION_KEY like every other secret (`sealedKey`; rekey.ts).
 * Neither is ever sent to a browser.
 */
export const voiceSettings = pgTable("voice_settings", {
  id: text("id").primaryKey().default("deployment"),
  enabled: boolean("enabled").notNull().default(false),
  model: text("model").notNull(),
  connectionUserId: text("connection_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  connectionId: text("connection_id"),
  sealedKey: text("sealed_key"),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
