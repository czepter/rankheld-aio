CREATE TABLE "recommendation_runs" (
	"project_id" integer PRIMARY KEY NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	"window_start" date,
	"window_end" date
);
--> statement-breakpoint
CREATE TABLE "recommendation_rules" (
	"project_id" integer NOT NULL,
	"rule_key" text NOT NULL,
	"section" text NOT NULL,
	"source" text NOT NULL,
	"count" integer NOT NULL,
	"clicks_at_stake" integer,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"path" text NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "recommendation_rules_project_id_rule_key_pk" PRIMARY KEY("project_id","rule_key")
);
--> statement-breakpoint
CREATE TABLE "recommendation_cards" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"page_url" text NOT NULL,
	"page_id" integer,
	"page_cuid" text,
	"state" text DEFAULT 'open' NOT NULL,
	"window_start" date NOT NULL,
	"window_end" date NOT NULL,
	"possible_clicks" integer DEFAULT 0 NOT NULL,
	"basis" text NOT NULL,
	"signals" jsonb NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" date,
	"effect" jsonb,
	"computed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "recommendation_cards_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE "recommendation_steps" (
	"card_id" bigint NOT NULL,
	"step_key" text NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"suggestions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"next_check" jsonb,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" date,
	CONSTRAINT "recommendation_steps_card_id_step_key_pk" PRIMARY KEY("card_id","step_key")
);
--> statement-breakpoint
ALTER TABLE "recommendation_runs" ADD CONSTRAINT "recommendation_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendation_rules" ADD CONSTRAINT "recommendation_rules_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendation_cards" ADD CONSTRAINT "recommendation_cards_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendation_cards" ADD CONSTRAINT "recommendation_cards_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recommendation_steps" ADD CONSTRAINT "recommendation_steps_card_id_recommendation_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."recommendation_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "recommendation_cards_open_page_unique" ON "recommendation_cards" USING btree ("project_id","page_url") WHERE "recommendation_cards"."state" = 'open';--> statement-breakpoint
CREATE INDEX "recommendation_cards_project_state_idx" ON "recommendation_cards" USING btree ("project_id","state","possible_clicks" DESC NULLS LAST);
