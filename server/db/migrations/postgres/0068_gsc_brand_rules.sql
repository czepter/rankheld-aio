CREATE TABLE "project_brand_rules" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"effect" text NOT NULL,
	"mode" text NOT NULL,
	"term" text NOT NULL,
	"normalized_term" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "project_brand_rules_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE "gsc_brand_daily" (
	"project_gsc_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"country" text NOT NULL,
	"segment" text NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"position_weight" double precision NOT NULL,
	"rules_hash" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_brand_rules" ADD CONSTRAINT "project_brand_rules_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsc_brand_daily" ADD CONSTRAINT "gsc_brand_daily_project_gsc_property_id_project_gsc_properties_id_fk" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_brand_rules_unique" ON "project_brand_rules" USING btree ("project_id","effect","mode","normalized_term");--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_brand_daily_unique" ON "gsc_brand_daily" USING btree ("project_gsc_property_id","date","country","segment");
