CREATE TABLE IF NOT EXISTS "serp_task_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"serp_keyword_id" integer NOT NULL,
	"provider_task_id" text NOT NULL,
	"enqueued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retrieved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "serp_task_log" ADD CONSTRAINT "serp_task_log_serp_keyword_id_serp_keywords_id_fk" FOREIGN KEY ("serp_keyword_id") REFERENCES "public"."serp_keywords"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "serp_task_log_provider_task_id_unique" ON "serp_task_log" ("provider_task_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "serp_task_log_open_idx" ON "serp_task_log" ("enqueued_at") WHERE "retrieved_at" IS NULL;
