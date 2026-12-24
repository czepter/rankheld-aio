-- Progress of deleting a whole account (RANKH-109). No foreign key: the row
-- outlives the user it describes.
CREATE TABLE IF NOT EXISTS "account_deletions" (
  "user_id" text PRIMARY KEY NOT NULL,
  "email" text,
  "name" text,
  "requested_by" text,
  "status" text NOT NULL,
  "step" text,
  "projects_total" integer,
  "projects_deleted" integer DEFAULT 0 NOT NULL,
  "google_revoke_failed" integer DEFAULT 0 NOT NULL,
  "google_revoked" integer DEFAULT 0 NOT NULL,
  "orphan_unit_ids" jsonb,
  "last_error" text,
  "attempts" integer DEFAULT 0 NOT NULL,
  "requested_at" timestamp with time zone DEFAULT now() NOT NULL,
  "started_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
