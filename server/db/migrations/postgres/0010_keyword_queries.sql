CREATE TABLE "keyword_queries" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "cuid" text NOT NULL,
  "project_id" integer NOT NULL,
  "query" text NOT NULL,
  "normalized_query" text NOT NULL,
  "first_seen_date" date,
  "last_seen_date" date,
  "target_page_id" integer,
  "target_page_url" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "keyword_queries_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
ALTER TABLE "keyword_queries" ADD CONSTRAINT "keyword_queries_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "keyword_queries" ADD CONSTRAINT "keyword_queries_target_page_id_pages_id_fk" FOREIGN KEY ("target_page_id") REFERENCES "public"."pages"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "keyword_queries_project_normalized_unique" ON "keyword_queries" USING btree ("project_id","normalized_query");
--> statement-breakpoint
CREATE INDEX "keyword_queries_project_last_seen_idx" ON "keyword_queries" USING btree ("project_id","last_seen_date" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "keyword_queries_target_page_idx" ON "keyword_queries" USING btree ("target_page_id");
