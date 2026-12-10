/** One rich-result (structured data) problem Google reported for a page. */
export type RichResultIssue = {
  type: string;
  severity: "ERROR" | "WARNING";
  message: string;
};

/** Google's latest index status of one page, as the page detail shows it. */
export type PageGoogleIndex = {
  /** When Google was asked, ISO. */
  checkedAt: string;
  /** PASS, PARTIAL, FAIL, NEUTRAL or VERDICT_UNSPECIFIED, as sent. */
  verdict: string | null;
  /** True when Google lists the page, false when not, null when unknown. */
  indexed: boolean | null;
  /** Google's own words, English; the client words it. */
  coverageState: string | null;
  /** When Google last crawled the page, ISO. */
  lastCrawlTime: string | null;
  /** Set only when Google chose a canonical other than the page itself. */
  googleCanonical: string | null;
  /** Rich result types with problems, with how many of each severity. */
  richResultIssues: Array<{ type: string; errors: number; warnings: number }>;
};
