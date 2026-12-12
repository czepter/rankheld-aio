CREATE TABLE "keyword_tags" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"color" smallint DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "keyword_tags_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE "saved_keywords" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"keyword" text NOT NULL,
	"normalized_keyword" text NOT NULL,
	"location_code" integer NOT NULL,
	"language_code" text NOT NULL,
	"source" text NOT NULL,
	"created_by_user_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "saved_keywords_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE "saved_keyword_tags" (
	"saved_keyword_id" bigint NOT NULL,
	"tag_id" bigint NOT NULL,
	CONSTRAINT "saved_keyword_tags_pk" PRIMARY KEY("saved_keyword_id","tag_id")
);
--> statement-breakpoint
ALTER TABLE "keyword_tags" ADD CONSTRAINT "keyword_tags_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_keywords" ADD CONSTRAINT "saved_keywords_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_keywords" ADD CONSTRAINT "saved_keywords_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_keyword_tags" ADD CONSTRAINT "saved_keyword_tags_saved_keyword_id_saved_keywords_id_fk" FOREIGN KEY ("saved_keyword_id") REFERENCES "public"."saved_keywords"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_keyword_tags" ADD CONSTRAINT "saved_keyword_tags_tag_id_keyword_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."keyword_tags"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "keyword_tags_project_name_unique" ON "keyword_tags" USING btree ("project_id","normalized_name");--> statement-breakpoint
CREATE UNIQUE INDEX "saved_keywords_project_keyword_market_unique" ON "saved_keywords" USING btree ("project_id","normalized_keyword","location_code","language_code");--> statement-breakpoint
CREATE INDEX "saved_keywords_project_created_idx" ON "saved_keywords" USING btree ("project_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "saved_keyword_tags_tag_idx" ON "saved_keyword_tags" USING btree ("tag_id");
