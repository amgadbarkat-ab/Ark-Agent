-- Files that are already here may have been sent without being recorded as sent, so they are never cleared.
ALTER TABLE "attachments" ADD COLUMN "clearable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "attachments" ALTER COLUMN "clearable" SET DEFAULT true;
