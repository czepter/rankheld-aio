ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "default_serp_location_code" integer;
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN IF NOT EXISTS "default_serp_language_code" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dataforseo_locations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"location_code" integer NOT NULL,
	"location_name" text NOT NULL,
	"location_code_parent" integer,
	"country_iso_code" text NOT NULL,
	"location_type" text NOT NULL,
	"default_language_code" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "dataforseo_locations_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dataforseo_languages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"language_code" text NOT NULL,
	"language_name" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "dataforseo_languages_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "dataforseo_locations_code_unique" ON "dataforseo_locations" USING btree ("location_code");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dataforseo_locations_type_idx" ON "dataforseo_locations" USING btree ("location_type");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dataforseo_locations_country_type_idx" ON "dataforseo_locations" USING btree ("country_iso_code","location_type");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "dataforseo_languages_code_unique" ON "dataforseo_languages" USING btree ("language_code");
