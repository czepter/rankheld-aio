CREATE TABLE "gsc_brand_rollup_state" (
	"project_gsc_property_id" integer PRIMARY KEY NOT NULL,
	"rules_hash" text NOT NULL,
	"status" text NOT NULL,
	"built_through" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gsc_brand_rollup_state" ADD CONSTRAINT "gsc_brand_rollup_state_project_gsc_property_id_project_gsc_properties_id_fk" FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id") ON DELETE cascade ON UPDATE no action;
