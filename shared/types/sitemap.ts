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
  | { kind: "manual" }
  /** Listed in the Search Console property, and not found by the crawler. */
  | { kind: "search-console" };

/** Whether the crawler reads a sitemap. A removed one is not listed at all. */
export type SitemapListState = "active" | "ignored";

/**
 * What Search Console says about a sitemap, from its latest listing of the
 * property. `listed` is false for a sitemap we know that was not sent there.
 */
export type SitemapSearchConsole = {
  listed: boolean;
  /** Day Google last received the sitemap, "2026-11-03". */
  sentAt?: string;
  /** Day Google last read it. */
  lastRead?: string;
  errors: number;
  warnings: number;
  /** When Search Console was asked, ISO. */
  checkedAt: string;
};
