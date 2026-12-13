-- The project's own place in a stored SERP, computed once when the SERP is
-- stored (serp_rankings.items holds the whole top list; every reader used to
-- scan it for the project domain). Keyed on the DOMAIN, not on a project: the
-- own position depends on the unit and the domain only. A row with a null rank
-- means "measured, not in the top list"; a missing row means "not computed
-- yet", for which readers fall back to serp_rankings.items.
-- No data is copied here: `pnpm serp:backfill-own-positions` (or the admin tool
-- admin_backfill_serp_own_positions) fills the history, and the nightly
-- maintenance run fills any pair that is still missing.
CREATE TABLE IF NOT EXISTS "serp_own_positions" (
	"serp_keyword_id" integer NOT NULL,
	"domain" text NOT NULL,
	"date" date NOT NULL,
	"rank" integer,
	"url" text,
	"title" text,
	"duplicate_urls" text[] DEFAULT '{}' NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "serp_own_positions" ADD CONSTRAINT "serp_own_positions_serp_keyword_id_serp_keywords_id_fk" FOREIGN KEY ("serp_keyword_id") REFERENCES "public"."serp_keywords"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
SELECT create_hypertable('serp_own_positions', 'date', chunk_time_interval => INTERVAL '30 days', if_not_exists => TRUE);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "serp_own_positions_unique" ON "serp_own_positions" USING btree ("serp_keyword_id","domain","date");--> statement-breakpoint
ALTER TABLE serp_own_positions SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'serp_keyword_id, domain',
  timescaledb.compress_orderby = 'date DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('serp_own_positions', INTERVAL '30 days', if_not_exists => TRUE);
