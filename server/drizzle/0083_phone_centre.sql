ALTER TABLE "phone_calls" ADD COLUMN "line_id" text;--> statement-breakpoint
ALTER TABLE "phone_line" ADD COLUMN "name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "phone_line" ADD COLUMN "agent_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;