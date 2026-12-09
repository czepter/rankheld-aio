CREATE TABLE "project_sitemaps" (
	"project_id" integer NOT NULL,
	"url" text NOT NULL,
	"origin" text DEFAULT 'detected' NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "project_sitemaps_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX "project_sitemaps_project_url_unique" ON "project_sitemaps" USING btree ("project_id","url");
