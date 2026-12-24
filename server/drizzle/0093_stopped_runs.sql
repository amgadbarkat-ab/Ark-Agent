CREATE TABLE "stopped_runs" (
	"run_id" text PRIMARY KEY NOT NULL,
	"stopped_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "stopped_runs_stopped_at_idx" ON "stopped_runs" USING btree ("stopped_at");