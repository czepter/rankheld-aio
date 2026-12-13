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
  /** The newest inspection in full, as `inspectedAt` dates it. */
  latest: UrlInspectionRecord;
  /** The one before it, for "was X, is Y"; null when there is none. */
  previous: UrlInspectionRecord | null;
  inspectedAt: string;
};

/** Who asked for an inspection. */
export type InspectionSource = "user" | "mcp" | "schedule";

/** The fields whose change is recorded in `changedFields`. */
export type InspectionDiffField =
  | "verdict"
  | "coverage_state"
  | "indexing_state"
  | "robots_txt_state"
  | "page_fetch_state"
  | "google_canonical"
  | "user_canonical";

/**
 * One stored answer of Google's URL Inspection API. Every text is Google's
 * (English) and external data; unknown enum values are passed on raw.
 */
export type UrlInspectionRecord = {
  /** Cuid of the page; null when the page is gone. */
  pageId: string | null;
  url: string;
  /** When Google was asked, ISO. */
  inspectedAt: string;
  source: InspectionSource;
  verdict: string | null;
  coverageState: string | null;
  indexingState: string | null;
  robotsTxtState: string | null;
  pageFetchState: string | null;
  crawledAs: string | null;
  lastCrawlAt: string | null;
  userCanonical: string | null;
  googleCanonical: string | null;
  referringSitemaps: string[];
  referringUrls: string[];
  /** Null when Google sent no rich results section. */
  richResults: {
    verdict: string | null;
    issues: RichResultIssue[];
    byType: Array<{ type: string; errors: number; warnings: number }>;
  } | null;
  /** Null when Google returned none. */
  mobileUsability: Record<string, unknown> | null;
  inspectionLink: string | null;
  /** Differences to the previous reading of the page; empty on the first. */
  changedFields: InspectionDiffField[];
};

/** `unknown_page`: the address is inside the property but is no page of the project. */
export type InspectionTargetStatus =
  | "ok"
  | "outside_property"
  | "unknown_page"
  | "quota_exceeded"
  | "reauth_required"
  | "failed";

export type InspectionTargetResult = {
  /** Cuid of the page when the target is a known page. */
  pageId: string | null;
  url: string;
  status: InspectionTargetStatus;
  /** English; the UI words `messageKey` itself. */
  message?: string;
  messageKey?: string;
  inspection?: UrlInspectionRecord;
};

export type InspectionQuotaInfo = {
  dayRemaining: number;
  dayLimit: number;
  minuteRemaining: number;
  minuteLimit: number;
  /** Kept for people: scheduled runs stop at this many left in the day. */
  reservedForUsers: number;
  /** Whether the nightly job re-inspects the project's pages. */
  recheckEnabled: boolean;
};
