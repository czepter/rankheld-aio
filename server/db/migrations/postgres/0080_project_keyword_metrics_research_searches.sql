CREATE TABLE "project_keyword_metrics" (
	"project_id" integer NOT NULL,
	"normalized_keyword" text NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"volume" integer,
	"cpc" real,
	"competition" real,
	"difficulty" smallint,
	"intent" text,
	"intent_source" text,
	"monthly_searches" jsonb,
	"national_location_code" integer,
	"clickstream" boolean DEFAULT false NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_keyword_metrics_pk" PRIMARY KEY("project_id","normalized_keyword","location_code","language_code")
);
--> statement-breakpoint
CREATE TABLE "research_searches" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"user_id" text,
	"kind" text NOT NULL,
	"params" jsonb NOT NULL,
	"params_hash" text NOT NULL,
	"result_rows" integer DEFAULT 0 NOT NULL,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_searches_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
ALTER TABLE "project_keyword_metrics" ADD CONSTRAINT "project_keyword_metrics_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_searches" ADD CONSTRAINT "research_searches_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_searches" ADD CONSTRAINT "research_searches_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "research_searches_project_kind_params_unique" ON "research_searches" USING btree ("project_id","kind","params_hash");--> statement-breakpoint
CREATE INDEX "research_searches_project_kind_opened_idx" ON "research_searches" USING btree ("project_id","kind","last_opened_at" DESC NULLS LAST);
