CREATE TABLE IF NOT EXISTS "page_groups" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "cuid" text NOT NULL,
  "project_id" integer NOT NULL,
  "name" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "page_groups_cuid_unique" UNIQUE("cuid"),
  CONSTRAINT "page_groups_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "page_group_rules" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "cuid" text NOT NULL,
  "group_id" integer NOT NULL,
  "field" text NOT NULL,
  "mode" text NOT NULL,
  "term" text NOT NULL,
  "normalized_term" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "page_group_rules_cuid_unique" UNIQUE("cuid"),
  CONSTRAINT "page_group_rules_group_id_page_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "page_groups"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "page_groups_project_name_unique" ON "page_groups" ("project_id","name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "page_groups_project_idx" ON "page_groups" ("project_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "page_group_rules_group_field_mode_term_unique" ON "page_group_rules" ("group_id","field","mode","normalized_term");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "page_group_rules_group_idx" ON "page_group_rules" ("group_id");
