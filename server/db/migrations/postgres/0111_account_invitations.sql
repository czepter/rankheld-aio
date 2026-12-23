-- Invitations to create an account on this instance. Only the SHA-256 of the
-- token is stored; the token itself is shown once, as a link.
-- Non-destructive and re-runnable.
CREATE TABLE IF NOT EXISTS "account_invitations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"token_sha256" text NOT NULL,
	"note" text NOT NULL,
	"weekly_measurements" integer DEFAULT 70 NOT NULL,
	"monthly_spend_usd" numeric(12, 2) DEFAULT 1 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"claimed_at" timestamp with time zone,
	"used_at" timestamp with time zone,
	"used_by" text,
	"revoked_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_invitations_cuid_unique" UNIQUE("cuid"),
	CONSTRAINT "account_invitations_token_sha256_unique" UNIQUE("token_sha256"),
	CONSTRAINT "account_invitations_weekly_measurements_check" CHECK ("account_invitations"."weekly_measurements" >= 0),
	CONSTRAINT "account_invitations_monthly_spend_usd_check" CHECK ("account_invitations"."monthly_spend_usd" >= 0)
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_invitations" ADD CONSTRAINT "account_invitations_used_by_user_id_fk" FOREIGN KEY ("used_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "account_invitations" ADD CONSTRAINT "account_invitations_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
