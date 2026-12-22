CREATE TABLE "training_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"status" text DEFAULT 'prepared' NOT NULL,
	"goal" text NOT NULL,
	"months" integer NOT NULL,
	"include_chats" boolean NOT NULL,
	"agent_names" jsonb NOT NULL,
	"package" text,
	"bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"agreed_at" timestamp with time zone,
	"agreed_version" text,
	"cancel_secret" text NOT NULL,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "training_requests" ADD CONSTRAINT "training_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "training_requests_user_idx" ON "training_requests" USING btree ("user_id");