CREATE TABLE "indexnow_url_state" (
	"project_id" integer NOT NULL,
	"url" text NOT NULL,
	"host" text GENERATED ALWAYS AS (lower(substring("url" from '^https?://([^/?#]+)'))) STORED,
	"last_submitted_at" timestamp with time zone,
	"last_lastmod" timestamp with time zone,
	"sitemap_lastmod" timestamp with time zone,
	"seen_at" timestamp with time zone,
	"baseline" boolean DEFAULT false NOT NULL,
	CONSTRAINT "indexnow_url_state_project_id_url_pk" PRIMARY KEY("project_id","url")
);
--> statement-breakpoint
ALTER TABLE "indexnow_url_state" ADD CONSTRAINT "indexnow_url_state_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "indexnow_url_state_project_seen_idx" ON "indexnow_url_state" USING btree ("project_id","seen_at");
