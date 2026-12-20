-- Project invitations (RANKH-81, stage 2a). A person is invited to a project by
-- e-mail address and holds a role once they accept. Only the SHA-256 of the
-- token is stored; the token itself is shown once, as a link. Non-destructive
-- and re-runnable. Nothing writes here while `teams.enabled` is off.
CREATE TABLE IF NOT EXISTS "project_invitations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"token_sha256" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"invited_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "project_invitations_cuid_unique" UNIQUE("cuid"),
	CONSTRAINT "project_invitations_role_check" CHECK ("project_invitations"."role" IN ('editor', 'viewer'))
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "project_invitations" ADD CONSTRAINT "project_invitations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "project_invitations" ADD CONSTRAINT "project_invitations_invited_by_user_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "project_invitations_token_sha256_unique" ON "project_invitations" USING btree ("token_sha256");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "project_invitations_project_idx" ON "project_invitations" USING btree ("project_id","created_at");
