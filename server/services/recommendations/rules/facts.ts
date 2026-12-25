/** What the rules read; loaded by the job with a fixed number of queries. */
export type PageRuleCounts = {
  count: number;
  /** Window clicks of the affected pages. */
  clicks: number;
  clientErrors: number;
  serverErrors: number;
  exampleUrl: string | null;
  exampleClicks: number | null;
};

export type RuleFacts = {
  /** False without Search Console data: click figures are then null. */
  hasClicks: boolean;
  httpErrors: PageRuleCounts;
  noindexWithTraffic: PageRuleCounts;
  canonicalElsewhere: PageRuleCounts;
  /** Active tracked keywords with their own rank at the last two measurements. */
  rankStates: ReadonlyArray<{
    keyword: string;
    /** Null when never measured. */
    measuredAt: string | null;
    rank: number | null;
    previousRank: number | null;
    /** False when the newest list ended early without the own page. */
    rankKnown: boolean;
    /**
     * How deep the newest list was checked; null or absent when that day
     * recorded no depth (then `measurementDepth` applies).
     */
    checkedDepth?: number | null;
  }>;
  /** The depth the project's account measures at (`serpDepthOfProject`). */
  measurementDepth: number;
  auditCritical: {
    runCuid: string;
    count: number;
    runDate?: string | null;
  } | null;
  notInSitemap: { count: number; exampleUrl: string | null };
  queriesWithoutTarget: { count: number; example: string | null };
  /** Of the 10 queries with the most clicks, those not tracked. */
  untrackedTopQueries: ReadonlyArray<{ query: string; clicks: number }>;
};
