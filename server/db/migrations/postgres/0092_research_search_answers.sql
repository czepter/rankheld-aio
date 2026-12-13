-- Which stored provider answers a research search of the history uses
-- (RANKH-49b). An expired answer is kept while at least one row here refers to
-- it, so a paid result stays readable as long as its search is in the list.
CREATE TABLE "research_search_answers" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"search_id" integer NOT NULL,
	"cache_id" bigint NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "research_search_answers" ADD CONSTRAINT "research_search_answers_search_id_research_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."research_searches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_search_answers" ADD CONSTRAINT "research_search_answers_cache_id_provider_response_cache_id_fk" FOREIGN KEY ("cache_id") REFERENCES "public"."provider_response_cache"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "research_search_answers_search_cache_unique" ON "research_search_answers" USING btree ("search_id","cache_id");--> statement-breakpoint
CREATE INDEX "research_search_answers_cache_idx" ON "research_search_answers" USING btree ("cache_id");
