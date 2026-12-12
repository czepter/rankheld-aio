/**
 * Reader for the `serp_competitors` answer (RANKH-53). Pure: the gateway stores
 * the raw provider payload and parses it again on every read, so a fix here
 * applies to cached rows too. Every metric the provider omits stays `null`; a
 * real 0 stays 0.
 */

export type SerpCompetitorItem = {
  domain: string;
  avgPosition: number | null;
  medianPosition: number | null;
  /** The provider's own relevance rating. */
  rating: number | null;
  /** Estimated monthly organic visits for the keywords searched. */
  estimatedTraffic: number | null;
  /** Of the keywords searched, how many the domain ranks for. */
  sharedKeywords: number | null;
  /** The provider's visibility estimate for these keywords. */
  visibility: number | null;
};

export type SerpCompetitorsAnswer = {
  rows: SerpCompetitorItem[];
  total: number | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** `serp_competitors`: one row per competing domain; a search without rows answers `items: null`. */
export function parseSerpCompetitors(payload: unknown): SerpCompetitorsAnswer {
  const rows: SerpCompetitorItem[] = [];
  let total: number | null = null;
  if (!isRecord(payload) || !Array.isArray(payload.tasks)) {
    return { rows, total };
  }
  for (const task of payload.tasks) {
    if (!isRecord(task) || !Array.isArray(task.result)) continue;
    for (const entry of task.result) {
      if (!isRecord(entry)) continue;
      const count = num(entry.total_count);
      if (count !== null) total = (total ?? 0) + count;
      if (!Array.isArray(entry.items)) continue;
      for (const item of entry.items) {
        if (!isRecord(item)) continue;
        const domain =
          typeof item.domain === "string" ? item.domain.trim() : "";
        if (domain === "") continue;
        rows.push({
          domain,
          avgPosition: num(item.avg_position),
          medianPosition: num(item.median_position),
          rating: num(item.rating),
          estimatedTraffic: num(item.etv),
          sharedKeywords: num(item.keywords_count),
          visibility: num(item.visibility),
        });
      }
    }
  }
  return { rows, total };
}
