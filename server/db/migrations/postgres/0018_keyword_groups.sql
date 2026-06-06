CREATE TABLE "keyword_groups" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "cuid" text NOT NULL,
  "project_id" integer NOT NULL,
  "name" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "keyword_groups_cuid_unique" UNIQUE("cuid"),
  CONSTRAINT "keyword_groups_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "keyword_group_rules" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "cuid" text NOT NULL,
  "group_id" integer NOT NULL,
  "mode" text NOT NULL,
  "term" text NOT NULL,
  "normalized_term" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "keyword_group_rules_cuid_unique" UNIQUE("cuid"),
  CONSTRAINT "keyword_group_rules_group_id_keyword_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "keyword_groups"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX "keyword_groups_project_name_unique" ON "keyword_groups" ("project_id","name");
--> statement-breakpoint
CREATE INDEX "keyword_groups_project_idx" ON "keyword_groups" ("project_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "keyword_group_rules_group_mode_term_unique" ON "keyword_group_rules" ("group_id","mode","normalized_term");
--> statement-breakpoint
CREATE INDEX "keyword_group_rules_group_idx" ON "keyword_group_rules" ("group_id");
