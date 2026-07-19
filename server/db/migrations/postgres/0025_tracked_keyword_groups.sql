CREATE TABLE IF NOT EXISTS "tracked_keyword_groups" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "tracked_keyword_groups_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tracked_keyword_group_rules" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"group_id" integer NOT NULL,
	"mode" text NOT NULL,
	"term" text NOT NULL,
	"normalized_term" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "tracked_keyword_group_rules_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
ALTER TABLE "tracked_keywords" ADD COLUMN IF NOT EXISTS "group_id" integer;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tracked_keyword_groups" ADD CONSTRAINT "tracked_keyword_groups_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tracked_keyword_group_rules" ADD CONSTRAINT "tracked_keyword_group_rules_group_id_tracked_keyword_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."tracked_keyword_groups"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tracked_keywords" ADD CONSTRAINT "tracked_keywords_group_id_tracked_keyword_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."tracked_keyword_groups"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tracked_keyword_groups_project_name_unique" ON "tracked_keyword_groups" USING btree ("project_id","name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tracked_keyword_groups_project_idx" ON "tracked_keyword_groups" USING btree ("project_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tracked_keyword_group_rules_group_mode_term_unique" ON "tracked_keyword_group_rules" USING btree ("group_id","mode","normalized_term");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tracked_keyword_group_rules_group_idx" ON "tracked_keyword_group_rules" USING btree ("group_id");
