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
  /**
   * The positions the domain holds, by keyword searched: what lets two rows of
   * one domain (`a.de` and `www.a.de`) be merged exactly instead of guessed at.
   * Null when the provider gave none.
   */
  keywordPositions: Record<string, number[]> | null;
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

/**
 * `keywords_positions`: keyword to the positions held. A number or a list of
 * numbers per keyword; anything else is ignored. Null for an empty or missing
 * field, so no merge pretends to know what it does not.
 */
function positionsOf(value: unknown): Record<string, number[]> | null {
  if (!isRecord(value)) return null;
  const out: Record<string, number[]> = {};
  for (const [keyword, raw] of Object.entries(value)) {
    const list = (Array.isArray(raw) ? raw : [raw]).filter(
      (entry): entry is number =>
        typeof entry === "number" && Number.isFinite(entry),
    );
    if (list.length > 0) out[keyword] = list;
  }
  return Object.keys(out).length > 0 ? out : null;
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
          keywordPositions: positionsOf(item.keywords_positions),
        });
      }
    }
  }
  return { rows, total };
}
