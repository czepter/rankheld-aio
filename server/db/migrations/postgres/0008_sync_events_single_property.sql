CREATE TABLE "sync_events" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "cuid" text NOT NULL,
  "project_id" integer NOT NULL,
  "project_gsc_property_id" integer,
  "sync_job_id" integer,
  "type" text NOT NULL,
  "title" text NOT NULL,
  "detail" text,
  "metadata" jsonb,
  "created_at" timestamp DEFAULT now() NOT NULL,
  CONSTRAINT "sync_events_cuid_unique" UNIQUE("cuid")
);

ALTER TABLE "sync_events"
  ADD CONSTRAINT "sync_events_project_id_projects_id_fk"
  FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id")
  ON DELETE cascade ON UPDATE no action;

ALTER TABLE "sync_events"
  ADD CONSTRAINT "sync_events_project_gsc_property_id_project_gsc_properties_id_fk"
  FOREIGN KEY ("project_gsc_property_id") REFERENCES "public"."project_gsc_properties"("id")
  ON DELETE set null ON UPDATE no action;

ALTER TABLE "sync_events"
  ADD CONSTRAINT "sync_events_sync_job_id_sync_jobs_id_fk"
  FOREIGN KEY ("sync_job_id") REFERENCES "public"."sync_jobs"("id")
  ON DELETE set null ON UPDATE no action;

CREATE INDEX "sync_events_project_id_idx"
  ON "sync_events" USING btree ("project_id", "id" DESC NULLS LAST);

CREATE UNIQUE INDEX "project_gsc_properties_project_unique"
  ON "project_gsc_properties" USING btree ("project_id");
