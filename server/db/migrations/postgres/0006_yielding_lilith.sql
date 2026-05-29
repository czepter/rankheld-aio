CREATE TABLE "page_snapshots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"page_id" integer,
	"date" date NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"status_code" integer,
	"rendering_mode" text,
	"avg_cwv_score" integer,
	"trend_30d" text DEFAULT 'stable' NOT NULL,
	"volatility_score" real,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "page_snapshots_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE "project_snapshots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"date" date NOT NULL,
	"metrics" jsonb NOT NULL,
	"vs_30d_ago" jsonb,
	"snapshot_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "project_snapshots_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE "query_snapshots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"date" date NOT NULL,
	"query" text NOT NULL,
	"clicks" integer NOT NULL,
	"impressions" integer NOT NULL,
	"ctr" real NOT NULL,
	"position" real NOT NULL,
	"trend_30d" text DEFAULT 'stable' NOT NULL,
	"volatility_score" real,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "query_snapshots_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE "query_volatilities" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"date" date NOT NULL,
	"query" text NOT NULL,
	"position_changes_30d" integer,
	"click_variance" real,
	"impression_variance" real,
	"stability_score" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "query_volatilities_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
ALTER TABLE "page_snapshots" ADD CONSTRAINT "page_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_snapshots" ADD CONSTRAINT "page_snapshots_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_snapshots" ADD CONSTRAINT "project_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "query_snapshots" ADD CONSTRAINT "query_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "query_volatilities" ADD CONSTRAINT "query_volatilities_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_snapshots_project_date_idx" ON "page_snapshots" USING btree ("project_id","date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "page_snapshots_page_date_idx" ON "page_snapshots" USING btree ("page_id","date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "project_snapshots_project_date_idx" ON "project_snapshots" USING btree ("project_id","date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "query_snapshots_project_date_idx" ON "query_snapshots" USING btree ("project_id","date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "query_snapshots_query_date_idx" ON "query_snapshots" USING btree ("query","date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "query_volatilities_project_date_idx" ON "query_volatilities" USING btree ("project_id","date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "query_volatilities_query_date_idx" ON "query_volatilities" USING btree ("query","date" DESC NULLS LAST);