ALTER TABLE "page_state_events" ADD COLUMN "heading_sequence" text;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "h1_count" smallint;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "image_count" integer;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "canonical_header" text;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "internal_link_count" integer;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "external_link_count" integer;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "html_truncated" boolean;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "content_type" text;--> statement-breakpoint
ALTER TABLE "page_state_events" ADD COLUMN "content_bytes" integer;--> statement-breakpoint
CREATE TABLE "project_rendering_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" integer NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rendering_mode" text NOT NULL,
	"previous_mode" text
);
--> statement-breakpoint
ALTER TABLE "project_rendering_events" ADD CONSTRAINT "project_rendering_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_rendering_events_project_captured_idx" ON "project_rendering_events" USING btree ("project_id","captured_at" DESC);
