/**
 * When a change is news. Every number the OnPage events derive from lives
 * here, so the SQL that narrows the history and the code that judges it read
 * the same value.
 */
export const ONPAGE_EVENT_THRESHOLDS = {
  /** "Inhalt stark gekürzt": the main content lost at least this share ... */
  contentDropShare: 0.5,
  /** ... of at least this many words. */
  contentDropMinWords: 150,

  /** "Inhalt wieder da": the words are back at this share of the pre-drop value ... */
  contentRecoveryShare: 0.8,
  /** ... within this many days of the drop. */
  recoveryLookbackDays: 90,

  /** Response time: the median of the last N checks against the N before. */
  responseWindow: 3,
  /** The newer median is at least this many times the older ... */
  responseFactor: 2,
  /** ... and at least this many milliseconds (the slower of the two). */
  responseMinMs: 1000,

  /**
   * A chain that is followed this many times without reaching a response that
   * is not a redirect is a loop of its own kind (`DEFAULT_MAX_REDIRECTS`).
   */
  redirectMaxHops: 10,
  /** A chain of at most this many redirects is normal ... */
  redirectChainOk: 1,
  /** ... one of at least this many is a longer chain. */
  redirectChainLong: 2,

  /** Lighthouse performance or SEO score: points between two runs. */
  lighthouseDelta: 15,

  /** "Bilder ohne Alt-Text": images without alt that appeared. */
  imagesMissingAltRise: 3,

  /** "Seite stark gewachsen": the response is this many times larger ... */
  pageGrowthFactor: 2,
  /** ... and at least this many bytes. */
  pageGrowthMinBytes: 500 * 1024,

  /** "Interne Links eingebrochen": the content lost this share of its links ... */
  linksDropShare: 0.5,
  /** ... of at least this many. */
  linksDropMinLinks: 10,

  /**
   * A change on many pages at once is one project-level row: at least this
   * many pages and at least this share of the pages checked in the same 24
   * hours.
   */
  siteWideMinPages: 5,
  siteWideShare: 0.2,
  siteWideWindowMs: 86_400_000,
  /** The frame lost this share of its internal links: a warning. */
  frameLinksDropShare: 0.3,

  /** Sitemap crawls looked into for pages that contradict them. */
  sitemapConflictCrawls: 30,
  /** URLs read per crawl and side for that. */
  sitemapConflictUrls: 100,
} as const;
