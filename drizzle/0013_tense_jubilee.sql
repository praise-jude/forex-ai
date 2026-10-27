CREATE TABLE "auto_execution_attempt_log" (
	"id" text PRIMARY KEY NOT NULL,
	"signal_id" text NOT NULL,
	"pair" text NOT NULL,
	"tier" text NOT NULL,
	"source" text NOT NULL,
	"direction" text NOT NULL,
	"account" text,
	"result" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
