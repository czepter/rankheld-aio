CREATE TABLE "performance_annotations" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "cuid" text NOT NULL,
  "project_id" integer NOT NULL,
  "user_id" text NOT NULL,
  "date" date NOT NULL,
  "note" text NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "performance_annotations_cuid_unique" UNIQUE("cuid"),
  CONSTRAINT "performance_annotations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE cascade ON UPDATE no action,
  CONSTRAINT "performance_annotations_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "performance_annotation_keywords" (
  "annotation_id" integer NOT NULL,
  "keyword" text NOT NULL,
  CONSTRAINT "performance_annotation_keywords_annotation_id_keyword_pk" PRIMARY KEY("annotation_id","keyword"),
  CONSTRAINT "performance_annotation_keywords_annotation_id_performance_annotations_id_fk" FOREIGN KEY ("annotation_id") REFERENCES "performance_annotations"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE "performance_annotation_pages" (
  "annotation_id" integer NOT NULL,
  "page" text NOT NULL,
  CONSTRAINT "performance_annotation_pages_annotation_id_page_pk" PRIMARY KEY("annotation_id","page"),
  CONSTRAINT "performance_annotation_pages_annotation_id_performance_annotations_id_fk" FOREIGN KEY ("annotation_id") REFERENCES "performance_annotations"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX "performance_annotations_project_date_idx" ON "performance_annotations" ("project_id","date");
--> statement-breakpoint
CREATE INDEX "performance_annotations_user_project_idx" ON "performance_annotations" ("user_id","project_id");
--> statement-breakpoint
CREATE INDEX "performance_annotation_keywords_keyword_idx" ON "performance_annotation_keywords" ("keyword");
--> statement-breakpoint
CREATE INDEX "performance_annotation_pages_page_idx" ON "performance_annotation_pages" ("page");
