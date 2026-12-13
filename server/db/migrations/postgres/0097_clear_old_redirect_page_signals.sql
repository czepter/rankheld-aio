-- 0056 cleared the target's title, headings, description and word count from
-- redirecting pages, but only where `redirect_count > 0`. That column exists
-- since 0042; a page last checked before then holds NULL there and kept the
-- target's values. A page that has left the sitemap is not checked again, so
-- nothing else would ever clear them.
--
-- `status_code` has always been the status of the checked URL itself (the
-- first hop), so a 3xx there is a redirect however old the row is.
--
-- Hand-written like 0056: a single UPDATE (no DELETE), on `pages` only. The
-- history in `page_state_events` stays as it was recorded.
UPDATE "pages"
  SET "title" = NULL,
      "canonical_url" = NULL,
      "meta_robots" = NULL,
      "x_robots_tag" = NULL,
      "meta_description" = NULL,
      "h1_count" = NULL,
      "h1_texts" = NULL,
      "heading_sequence" = NULL,
      "word_count" = NULL,
      "content_hash" = NULL,
      "image_count" = NULL,
      "images_missing_alt" = NULL,
      "canonical_header" = NULL,
      "internal_link_count" = NULL,
      "external_link_count" = NULL,
      "html_truncated" = NULL
  WHERE "status_code" BETWEEN 300 AND 399;
