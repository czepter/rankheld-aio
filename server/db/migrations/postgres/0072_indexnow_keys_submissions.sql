CREATE TABLE "indexnow_keys" (
	"project_id" integer PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"hosts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"auto_submit" boolean DEFAULT false NOT NULL,
	"auto_daily_cap" integer DEFAULT 500 NOT NULL,
	"baseline_pending" boolean DEFAULT false NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "indexnow_keys_key_unique" UNIQUE("key"),
	CONSTRAINT "indexnow_keys_auto_daily_cap_range" CHECK ("auto_daily_cap" BETWEEN 1 AND 10000)
);
--> statement-breakpoint
CREATE TABLE "indexnow_submissions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"host" text NOT NULL,
	"source" text NOT NULL,
	"url_count" integer NOT NULL,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"skipped" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"deferred_count" integer DEFAULT 0 NOT NULL,
	"daily_cap" integer,
	"endpoint" text NOT NULL,
	"response_status" integer,
	"fallback_used" boolean DEFAULT false NOT NULL,
	"result" text NOT NULL,
	"error" text,
	"requested_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "indexnow_submissions_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
ALTER TABLE "indexnow_keys" ADD CONSTRAINT "indexnow_keys_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "indexnow_keys" ADD CONSTRAINT "indexnow_keys_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "indexnow_submissions" ADD CONSTRAINT "indexnow_submissions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "indexnow_submissions" ADD CONSTRAINT "indexnow_submissions_requested_by_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "indexnow_submissions_project_created_idx" ON "indexnow_submissions" USING btree ("project_id","created_at" DESC NULLS LAST);
