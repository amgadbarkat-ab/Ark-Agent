CREATE TABLE "support_seen" (
	"user_id" text NOT NULL,
	"thing" text NOT NULL,
	"seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "support_seen_user_id_thing_pk" PRIMARY KEY("user_id","thing")
);
