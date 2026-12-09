/**
 * Where a sitemap was found. The reader sees it as a sentence, so the kind
 * says which sentence and `ref` fills it in.
 */
export type SitemapSource =
  | { kind: "robots" }
  /** Read at a path the crawler tries; `ref` is the path. */
  | { kind: "path"; ref: string }
  /** Listed inside another sitemap; `ref` is that sitemap's file name. */
  | { kind: "index"; ref: string }
  /** Added by the user. */
  | { kind: "manual" };

/** Whether the crawler reads a sitemap. A removed one is not listed at all. */
export type SitemapListState = "active" | "ignored";
