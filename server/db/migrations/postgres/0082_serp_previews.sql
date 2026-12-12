CREATE TABLE "serp_previews" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"requested_by_user_id" text,
	"source" text NOT NULL,
	"keyword" text NOT NULL,
	"normalized_keyword" text NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"device" text NOT NULL,
	"depth" integer NOT NULL,
	"reads_requested" integer NOT NULL,
	"reads_ok" integer DEFAULT 0 NOT NULL,
	"reads_failed" integer DEFAULT 0 NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"result" jsonb,
	"expected_usd" numeric(14, 8) NOT NULL,
	"cost_usd" numeric(14, 8) DEFAULT 0 NOT NULL,
	"charged_usd" numeric(14, 8) DEFAULT 0 NOT NULL,
	"failure_reason" text,
	"spend_reservation_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	CONSTRAINT "serp_previews_cuid_unique" UNIQUE("cuid"),
	CONSTRAINT "serp_previews_source_check" CHECK ("source" IN ('ui', 'mcp')),
	CONSTRAINT "serp_previews_state_check" CHECK ("state" IN ('pending', 'done', 'partial', 'failed')),
	CONSTRAINT "serp_previews_depth_check" CHECK ("depth" IN (10, 100)),
	CONSTRAINT "serp_previews_reads_check" CHECK ("reads_requested" BETWEEN 1 AND 3)
);
--> statement-breakpoint
CREATE TABLE "serp_preview_reads" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"preview_id" bigint NOT NULL,
	"seq" integer NOT NULL,
	"provider_task_id" text,
	"state" text DEFAULT 'posted' NOT NULL,
	"items" jsonb,
	"features" jsonb,
	"feature_items" jsonb,
	"depth_fetched" integer,
	"status_code" integer,
	"cost_usd" numeric(14, 8) DEFAULT 0 NOT NULL,
	"posted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retrieved_at" timestamp with time zone,
	CONSTRAINT "serp_preview_reads_state_check" CHECK ("state" IN ('posted', 'ok', 'partial', 'empty', 'failed', 'abandoned'))
);
--> statement-breakpoint
ALTER TABLE "serp_previews" ADD CONSTRAINT "serp_previews_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "serp_previews" ADD CONSTRAINT "serp_previews_requested_by_user_id_user_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "serp_previews" ADD CONSTRAINT "serp_previews_spend_reservation_id_spend_reservations_id_fk" FOREIGN KEY ("spend_reservation_id") REFERENCES "public"."spend_reservations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "serp_preview_reads" ADD CONSTRAINT "serp_preview_reads_preview_id_serp_previews_id_fk" FOREIGN KEY ("preview_id") REFERENCES "public"."serp_previews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "serp_previews_pending_key_unique" ON "serp_previews" USING btree ("project_id","normalized_keyword","location_code","language_code","device","depth") WHERE "state" = 'pending';--> statement-breakpoint
CREATE INDEX "serp_previews_project_created_idx" ON "serp_previews" USING btree ("project_id","created_at" DESC);--> statement-breakpoint
CREATE INDEX "serp_previews_created_idx" ON "serp_previews" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "serp_previews_spend_reservation_idx" ON "serp_previews" USING btree ("spend_reservation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "serp_preview_reads_provider_task_unique" ON "serp_preview_reads" USING btree ("provider_task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "serp_preview_reads_preview_seq_unique" ON "serp_preview_reads" USING btree ("preview_id","seq");--> statement-breakpoint
CREATE INDEX "serp_preview_reads_posted_idx" ON "serp_preview_reads" USING btree ("posted_at") WHERE "state" = 'posted';
