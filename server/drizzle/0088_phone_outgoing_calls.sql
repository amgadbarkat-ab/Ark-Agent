CREATE TABLE "phone_features" (
	"id" text PRIMARY KEY NOT NULL,
	"outgoing_calls" boolean DEFAULT false NOT NULL,
	"approval_calls" boolean DEFAULT false NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "phone_calls" ADD COLUMN "direction" text DEFAULT 'incoming' NOT NULL;--> statement-breakpoint
ALTER TABLE "phone_features" ADD CONSTRAINT "phone_features_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;