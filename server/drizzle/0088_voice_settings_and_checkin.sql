CREATE TABLE "voice_settings" (
	"id" text PRIMARY KEY DEFAULT 'deployment' NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"model" text NOT NULL,
	"connection_user_id" text,
	"connection_id" text,
	"sealed_key" text,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "activation_state" ADD COLUMN "last_check_in_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "activation_state" ADD COLUMN "last_check_in_error" text;--> statement-breakpoint
ALTER TABLE "voice_settings" ADD CONSTRAINT "voice_settings_connection_user_id_users_id_fk" FOREIGN KEY ("connection_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;