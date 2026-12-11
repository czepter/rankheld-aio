-- A URL that redirects has no document of its own. Until now the status check
-- followed the redirect and stored the target's title, headings, description
-- and word count on the redirecting URL, so one page's title showed over
-- another page's URL. The check no longer does that; this clears what it
-- already stored.
--
-- Hand-written like 0038/0039: drizzle-kit generate cannot be used here.
-- A single UPDATE (no DELETE), on `pages` only. The history in
-- `page_state_events` stays as it was recorded.
--
-- `redirect_count` is written by the same check as the signals, so it is the
-- redirect the signals were read through. Rows the check never reached hold
-- NULL there and are left alone.
--
-- Locking: one pass over the redirecting rows of `pages`, under the row locks
-- of an ordinary UPDATE.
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
  WHERE "redirect_count" > 0;
