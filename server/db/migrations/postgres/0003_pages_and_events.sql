-- Create pages table and page_state_events hypertable for Phase 2.3

-- Create pages table (discovered URLs within a project)
CREATE TABLE "pages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"url" text NOT NULL,
	"last_seen_date" date,
	"rendering_mode" text,
	"status_code" integer,
	"last_status_check_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "pages_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint

-- Create page_state_events table (will be converted to hypertable)
CREATE TABLE "page_state_events" (
	"page_id" integer NOT NULL,
	"timestamp" timestamp with time zone NOT NULL DEFAULT now(),
	"event_type" text NOT NULL,
	"metadata" jsonb
);
--> statement-breakpoint

-- Add foreign key constraints
ALTER TABLE "pages" ADD CONSTRAINT "pages_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "page_state_events" ADD CONSTRAINT "page_state_events_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

-- Create unique index for (projectId, url) constraint
CREATE UNIQUE INDEX "pages_unique" ON "pages" USING btree ("project_id","url");
--> statement-breakpoint

-- Create indexes for status check queries
CREATE INDEX "pages_project_status_check_idx" ON "pages" USING btree ("project_id","last_status_check_at");
--> statement-breakpoint

-- Create indexes for rendering mode queries
CREATE INDEX "pages_project_rendering_idx" ON "pages" USING btree ("project_id","rendering_mode");
--> statement-breakpoint

-- Convert page_state_events to TimescaleDB hypertable with 7-day chunks
SELECT create_hypertable('page_state_events', 'timestamp', chunk_time_interval => INTERVAL '7 days', if_not_exists => TRUE);
--> statement-breakpoint

-- Create index on (pageId, timestamp) for efficient event queries
CREATE INDEX IF NOT EXISTS page_state_events_page_timestamp_idx ON "page_state_events" (page_id, timestamp DESC);
--> statement-breakpoint

-- Create index on (eventType, timestamp) for filtering by event type
CREATE INDEX IF NOT EXISTS page_state_events_type_timestamp_idx ON "page_state_events" (event_type, timestamp DESC);
--> statement-breakpoint

-- Enable compression for page_state_events
ALTER TABLE page_state_events SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'page_id',
  timescaledb.compress_orderby = 'timestamp DESC'
);
--> statement-breakpoint
SELECT add_compression_policy('page_state_events', INTERVAL '30 days', if_not_exists => TRUE);
