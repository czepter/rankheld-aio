-- What the checks against a page's keyword and place read (RANKH-85 to 87).
ALTER TABLE "audit_pages" ADD COLUMN "heading_outline" jsonb;--> statement-breakpoint
ALTER TABLE "audit_pages" ADD COLUMN "keyword_hits" integer;
