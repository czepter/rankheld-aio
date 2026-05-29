CREATE TABLE "page_state_events" (
	"page_id" integer NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"event_type" text NOT NULL,
	"metadata" jsonb
);
--> statement-breakpoint
CREATE TABLE "pages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"url" text NOT NULL,
	"last_seen_date" date,
	"rendering_mode" text,
	"status_code" integer,
	"last_status_check_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "projects_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
ALTER TABLE "page_state_events" ADD CONSTRAINT "page_state_events_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pages_unique" ON "pages" USING btree ("project_id","url");--> statement-breakpoint
CREATE INDEX "pages_project_status_check_idx" ON "pages" USING btree ("project_id","last_status_check_at");--> statement-breakpoint
CREATE INDEX "pages_project_rendering_idx" ON "pages" USING btree ("project_id","rendering_mode");