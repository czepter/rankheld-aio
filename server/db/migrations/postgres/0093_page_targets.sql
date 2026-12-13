-- The main keyword and optional place a page is meant to be found for
-- (RANKH-84). Holds only what the owner confirmed.
CREATE TABLE "page_targets" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"page_id" integer NOT NULL,
	"keyword" text NOT NULL,
	"place" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "page_targets_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
ALTER TABLE "page_targets" ADD CONSTRAINT "page_targets_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_targets" ADD CONSTRAINT "page_targets_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "page_targets_page_unique" ON "page_targets" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "page_targets_project_idx" ON "page_targets" USING btree ("project_id");
