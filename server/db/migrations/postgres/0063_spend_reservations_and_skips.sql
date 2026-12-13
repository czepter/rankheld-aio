CREATE TABLE "spend_reservations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" integer,
	"user_id" text,
	"feature" text NOT NULL,
	"class" text NOT NULL,
	"reserved_usd" numeric(14, 8) NOT NULL,
	"reserved_actual_usd" numeric(14, 8) NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"settled_usd" numeric(14, 8),
	"settled_actual_usd" numeric(14, 8),
	"ledger_entry_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "spend_reservations_class_check" CHECK ("class" IN ('scheduled', 'adhoc')),
	CONSTRAINT "spend_reservations_state_check" CHECK ("state" IN ('open', 'settled', 'released', 'expired'))
);
--> statement-breakpoint
ALTER TABLE "spend_reservations" ADD CONSTRAINT "spend_reservations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spend_reservations" ADD CONSTRAINT "spend_reservations_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spend_reservations" ADD CONSTRAINT "spend_reservations_ledger_entry_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."provider_cost_entries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "spend_reservations_open_project_idx" ON "spend_reservations" USING btree ("project_id") WHERE "state" = 'open';--> statement-breakpoint
CREATE INDEX "spend_reservations_open_expires_idx" ON "spend_reservations" USING btree ("expires_at") WHERE "state" = 'open';--> statement-breakpoint
CREATE TABLE "spend_skips" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" integer,
	"feature" text NOT NULL,
	"scope" text NOT NULL,
	"period_start" date NOT NULL,
	"units" integer NOT NULL,
	"occurrences" integer DEFAULT 1 NOT NULL,
	"first_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "spend_skips_project_feature_scope_period_unique" UNIQUE NULLS NOT DISTINCT("project_id","feature","scope","period_start")
);
--> statement-breakpoint
ALTER TABLE "spend_skips" ADD CONSTRAINT "spend_skips_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
