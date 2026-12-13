-- Domain figures over time and side by side (RANKH-88, 89), and the manual
-- start page checklist (RANKH-90).
CREATE TABLE "domain_metrics" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"domain" text NOT NULL,
	"day" date NOT NULL,
	"source" text NOT NULL,
	"state" text NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"estimated_traffic" integer,
	"organic_keywords" integer,
	"rank" integer,
	"referring_domains" integer,
	"backlinks" bigint,
	"spam_score" integer,
	"lost_links" jsonb,
	"spam_links" jsonb,
	"fetched_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "domain_metrics_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE "domain_watches" (
	"project_id" integer PRIMARY KEY NOT NULL,
	"interval" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_checklists" (
	"project_id" integer PRIMARY KEY NOT NULL,
	"checked" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "domain_metrics" ADD CONSTRAINT "domain_metrics_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "domain_watches" ADD CONSTRAINT "domain_watches_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_checklists" ADD CONSTRAINT "project_checklists_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "domain_metrics_reading_unique" ON "domain_metrics" USING btree ("project_id","domain","day","source");
