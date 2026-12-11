CREATE TABLE "search_opportunities" (
	"project_id" integer NOT NULL,
	"page_url" text NOT NULL,
	"page_id" integer,
	"window_start" date NOT NULL,
	"window_end" date NOT NULL,
	"demand_impressions" integer NOT NULL,
	"candidate_queries" integer NOT NULL,
	"avg_position" real NOT NULL,
	"value_basis" text NOT NULL,
	"value_raw" real,
	"demand_pct" real NOT NULL,
	"value_pct" real,
	"value_missing_reason" text,
	"reach_pct" real NOT NULL,
	"score" integer NOT NULL,
	"top_queries" jsonb NOT NULL,
	"ga_first_day" date,
	"ga_last_day" date,
	"ga_days_with_data" integer NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "search_opportunities_project_id_page_url_pk" PRIMARY KEY("project_id","page_url")
);
--> statement-breakpoint
ALTER TABLE "search_opportunities" ADD CONSTRAINT "search_opportunities_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "search_opportunities" ADD CONSTRAINT "search_opportunities_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "search_opportunities_project_score_idx" ON "search_opportunities" USING btree ("project_id","score" DESC NULLS LAST,"demand_impressions" DESC NULLS LAST,"page_url");
