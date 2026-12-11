CREATE TABLE "ga_daily" (
	"project_ga_property_id" integer NOT NULL,
	"date" date NOT NULL,
	"sessions" integer NOT NULL,
	"active_users" integer NOT NULL,
	"engaged_sessions" integer NOT NULL,
	"key_events" integer NOT NULL,
	"revenue" numeric(18, 4) NOT NULL,
	"fetched_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ga_daily" ADD CONSTRAINT "ga_daily_project_ga_property_id_project_ga_properties_id_fk" FOREIGN KEY ("project_ga_property_id") REFERENCES "public"."project_ga_properties"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "ga_daily_unique" ON "ga_daily" USING btree ("project_ga_property_id","date");
--> statement-breakpoint
SELECT create_hypertable('ga_daily', 'date', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint
ALTER TABLE ga_daily SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'project_ga_property_id',
  timescaledb.compress_orderby = 'date DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('ga_daily', INTERVAL '30 days', if_not_exists => TRUE);
