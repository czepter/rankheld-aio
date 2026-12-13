CREATE TABLE "serp_day_withheld" (
	"project_id" integer NOT NULL,
	"serp_keyword_id" integer NOT NULL,
	"date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "serp_day_withheld_project_id_serp_keyword_id_date_pk" PRIMARY KEY("project_id","serp_keyword_id","date")
);
--> statement-breakpoint
ALTER TABLE "serp_day_withheld" ADD CONSTRAINT "serp_day_withheld_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "serp_day_withheld" ADD CONSTRAINT "serp_day_withheld_serp_keyword_id_serp_keywords_id_fk" FOREIGN KEY ("serp_keyword_id") REFERENCES "public"."serp_keywords"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "serp_day_withheld_unit_date_idx" ON "serp_day_withheld" USING btree ("serp_keyword_id","date");
