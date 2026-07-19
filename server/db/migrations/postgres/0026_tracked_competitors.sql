CREATE TABLE IF NOT EXISTS "tracked_competitors" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"domain" text NOT NULL,
	"label" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "tracked_competitors_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tracked_competitor_declines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"domain" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "tracked_competitor_declines_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tracked_competitors" ADD CONSTRAINT "tracked_competitors_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tracked_competitor_declines" ADD CONSTRAINT "tracked_competitor_declines_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tracked_competitors_project_domain_unique" ON "tracked_competitors" USING btree ("project_id","domain");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tracked_competitors_project_idx" ON "tracked_competitors" USING btree ("project_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tracked_competitor_declines_project_domain_unique" ON "tracked_competitor_declines" USING btree ("project_id","domain");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tracked_competitor_declines_project_idx" ON "tracked_competitor_declines" USING btree ("project_id");
