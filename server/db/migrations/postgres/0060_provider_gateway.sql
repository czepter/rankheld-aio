CREATE TABLE "provider_cost_entries" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	"user_id" text,
	"actor_reason" text,
	"provider" text NOT NULL,
	"feature" text NOT NULL,
	"endpoint" text NOT NULL,
	"units" integer DEFAULT 1 NOT NULL,
	"cost_usd" numeric(14, 8) NOT NULL,
	"cached" boolean DEFAULT false NOT NULL,
	"external_task_id" text,
	"adjusts_entry_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_cost_entries_scope_check" CHECK ("scope" IN ('project', 'system'))
);
--> statement-breakpoint
ALTER TABLE "provider_cost_entries" ADD CONSTRAINT "provider_cost_entries_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_cost_entries" ADD CONSTRAINT "provider_cost_entries_adjusts_entry_id_fk" FOREIGN KEY ("adjusts_entry_id") REFERENCES "public"."provider_cost_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "provider_cost_entries_external_task_unique" ON "provider_cost_entries" USING btree ("provider","external_task_id") WHERE "external_task_id" is not null and "cached" = false and "adjusts_entry_id" is null;--> statement-breakpoint
CREATE INDEX "provider_cost_entries_created_idx" ON "provider_cost_entries" USING btree ("created_at" DESC);--> statement-breakpoint
CREATE INDEX "provider_cost_entries_adjusts_idx" ON "provider_cost_entries" USING btree ("adjusts_entry_id") WHERE "adjusts_entry_id" is not null;--> statement-breakpoint
CREATE TABLE "provider_charges" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"entry_id" bigint NOT NULL,
	"project_id" integer,
	"feature" text NOT NULL,
	"charged_usd" numeric(14, 8) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "provider_charges" ADD CONSTRAINT "provider_charges_entry_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."provider_cost_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_charges" ADD CONSTRAINT "provider_charges_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "provider_charges_entry_project_unique" ON "provider_charges" USING btree ("entry_id","project_id");--> statement-breakpoint
CREATE INDEX "provider_charges_project_created_idx" ON "provider_charges" USING btree ("project_id","created_at" DESC);--> statement-breakpoint
CREATE INDEX "provider_charges_created_idx" ON "provider_charges" USING btree ("created_at" DESC);--> statement-breakpoint
CREATE TABLE "provider_cost_daily" (
	"day" date NOT NULL,
	"project_id" integer,
	"provider" text NOT NULL,
	"feature" text NOT NULL,
	"charged_usd" numeric(14, 8) DEFAULT 0 NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"cached_calls" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "provider_cost_daily_unique" UNIQUE NULLS NOT DISTINCT("day","project_id","provider","feature")
);
--> statement-breakpoint
CREATE TABLE "provider_actual_daily" (
	"day" date NOT NULL,
	"scope" text NOT NULL,
	"provider" text NOT NULL,
	"feature" text NOT NULL,
	"cost_usd" numeric(14, 8) DEFAULT 0 NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"cached_calls" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "provider_actual_daily_day_scope_provider_feature_pk" PRIMARY KEY("day","scope","provider","feature"),
	CONSTRAINT "provider_actual_daily_scope_check" CHECK ("scope" IN ('project', 'system'))
);
--> statement-breakpoint
CREATE TABLE "provider_response_cache" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" integer,
	"cache_key" text NOT NULL,
	"provider" text NOT NULL,
	"endpoint" text NOT NULL,
	"feature" text NOT NULL,
	"params" jsonb NOT NULL,
	"payload" jsonb NOT NULL,
	"cost_usd" numeric(14, 8) NOT NULL,
	"ledger_entry_id" bigint,
	"fetched_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "provider_response_cache_scope_key_unique" UNIQUE NULLS NOT DISTINCT("project_id","cache_key")
);
--> statement-breakpoint
ALTER TABLE "provider_response_cache" ADD CONSTRAINT "provider_response_cache_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_response_cache" ADD CONSTRAINT "provider_response_cache_ledger_entry_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."provider_cost_entries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "provider_response_cache_expires_idx" ON "provider_response_cache" USING btree ("expires_at");
