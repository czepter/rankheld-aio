/**
 * Readers for the domain research answers. Pure: the gateway stores the raw
 * provider payload and parses it again on every read, so a fix here applies to
 * cached rows too. Every metric the provider omits stays `null`; a real 0
 * stays 0.
 */

export type RankedKeywordItem = {
  keyword: string;
  rank: number | null;
  volume: number | null;
  estimatedTraffic: number | null;
  cpc: number | null;
  rankingUrl: string | null;
  difficulty: number | null;
};

export type RankedKeywordsAnswer = {
  rows: RankedKeywordItem[];
  /** Rows that match the filter in total, when the provider says. */
  total: number | null;
};

export type RelevantPageItem = {
  url: string;
  estimatedTraffic: number | null;
  keywordCount: number | null;
};

export type RelevantPagesAnswer = {
  rows: RelevantPageItem[];
  total: number | null;
};

export type DomainOverviewAnswer = {
  /** The provider answered with a metrics row for the target. */
  found: boolean;
  estimatedTraffic: number | null;
  organicKeywords: number | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function resultEntries(payload: unknown): Record<string, unknown>[] {
  if (!isRecord(payload) || !Array.isArray(payload.tasks)) return [];
  const entries: Record<string, unknown>[] = [];
  for (const task of payload.tasks) {
    if (!isRecord(task) || !Array.isArray(task.result)) continue;
    for (const entry of task.result) {
      if (isRecord(entry)) entries.push(entry);
    }
  }
  return entries;
}

function itemsOf(entry: Record<string, unknown>): Record<string, unknown>[] {
  return Array.isArray(entry.items) ? entry.items.filter(isRecord) : [];
}

function totalOf(payload: unknown): number | null {
  let total: number | null = null;
  for (const entry of resultEntries(payload)) {
    const value = num(entry.total_count);
    if (value !== null) total = (total ?? 0) + value;
  }
  return total;
}

/** `domain_rank_overview`: the organic metrics of the first row. */
export function parseDomainOverview(payload: unknown): DomainOverviewAnswer {
  for (const entry of resultEntries(payload)) {
    for (const item of itemsOf(entry)) {
      const metrics = isRecord(item.metrics) ? item.metrics : null;
      const organic =
        metrics && isRecord(metrics.organic) ? metrics.organic : null;
      if (!organic) continue;
      return {
        found: true,
        estimatedTraffic: num(organic.etv),
        organicKeywords: num(organic.count),
      };
    }
  }
  return { found: false, estimatedTraffic: null, organicKeywords: null };
}

/** `ranked_keywords`: one row per ranking keyword. A seed without rows answers `items: null`. */
export function parseRankedKeywords(payload: unknown): RankedKeywordsAnswer {
  const rows: RankedKeywordItem[] = [];
  for (const entry of resultEntries(payload)) {
    for (const item of itemsOf(entry)) {
      const data = isRecord(item.keyword_data) ? item.keyword_data : {};
      const keyword = str(data.keyword)?.trim() ?? "";
      if (keyword === "") continue;
      const info = isRecord(data.keyword_info) ? data.keyword_info : {};
      const properties = isRecord(data.keyword_properties)
        ? data.keyword_properties
        : {};
      const element = isRecord(item.ranked_serp_element)
        ? item.ranked_serp_element
        : {};
      const serp = isRecord(element.serp_item) ? element.serp_item : {};
      const difficulty = num(properties.keyword_difficulty);
      rows.push({
        keyword,
        rank: num(serp.rank_group),
        volume: num(info.search_volume),
        estimatedTraffic: num(serp.etv),
        cpc: num(info.cpc),
        rankingUrl: str(serp.url),
        difficulty: difficulty === null ? null : Math.round(difficulty),
      });
    }
  }
  return { rows, total: totalOf(payload) };
}

/** `relevant_pages`: one row per page with organic metrics. */
export function parseRelevantPages(payload: unknown): RelevantPagesAnswer {
  const rows: RelevantPageItem[] = [];
  for (const entry of resultEntries(payload)) {
    for (const item of itemsOf(entry)) {
      const url = str(item.page_address);
      if (url === null) continue;
      const metrics = isRecord(item.metrics) ? item.metrics : {};
      const organic = isRecord(metrics.organic) ? metrics.organic : {};
      rows.push({
        url,
        estimatedTraffic: num(organic.etv),
        keywordCount: num(organic.count),
      });
    }
  }
  return { rows, total: totalOf(payload) };
}
