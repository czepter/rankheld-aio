import {
  toSearchIntent,
  type SearchIntent,
} from "~~/shared/utils/search-intent";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";
import type { MonthlySearch } from "~~/shared/types/keyword-research";

/**
 * Readers for the keyword research answers. Pure: the gateway stores the raw
 * provider payload and parses it again on every read, so a fix here applies to
 * cached rows too. Every metric the provider omits stays `null`; a real 0
 * stays 0.
 */

/** One keyword of a Labs answer (suggestions, ideas, related, overview). */
export type ProviderKeywordRow = {
  keyword: string;
  normalizedKeyword: string;
  volume: number | null;
  cpc: number | null;
  /** 0 to 1. */
  competition: number | null;
  /** 0 to 100. */
  difficulty: number | null;
  intent: SearchIntent | null;
  monthlySearches: MonthlySearch[] | null;
  /** Volume and monthly searches are the clickstream-normalised values. */
  clickstream: boolean;
};

export type KeywordListAnswer = {
  rows: ProviderKeywordRow[];
  /** What the provider says it holds in total, when it says. */
  totalCount: number | null;
};

/** One keyword of a Google Ads answer. */
export type AdsKeywordRow = {
  keyword: string;
  normalizedKeyword: string;
  volume: number | null;
  cpc: number | null;
  /** 0 to 1 (the provider's 0 to 100 index divided by 100). */
  competition: number | null;
  monthlySearches: MonthlySearch[] | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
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

function monthly(value: unknown): MonthlySearch[] | null {
  if (!Array.isArray(value)) return null;
  const months: MonthlySearch[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const year = num(item.year);
    const month = num(item.month);
    if (year === null || month === null) continue;
    months.push({ year, month, searchVolume: num(item.search_volume) ?? 0 });
  }
  return months.length > 0 ? months : null;
}

/** An item of a Labs answer; `related_keywords` nests it under `keyword_data`. */
function labsRow(item: Record<string, unknown>): ProviderKeywordRow | null {
  const data = isRecord(item.keyword_data) ? item.keyword_data : item;
  const keyword = typeof data.keyword === "string" ? data.keyword.trim() : "";
  if (keyword === "") return null;
  const info = isRecord(data.keyword_info) ? data.keyword_info : {};
  const properties = isRecord(data.keyword_properties)
    ? data.keyword_properties
    : {};
  const intentInfo = isRecord(data.search_intent_info)
    ? data.search_intent_info
    : {};
  const difficulty = num(properties.keyword_difficulty);
  // With `include_clickstream_data` the provider adds separate objects: the
  // volume normalised with clickstream data is the refined one, `keyword_info`
  // keeps the plain Google Ads value. A keyword the provider has no
  // clickstream for lacks the object (or its volume), and an object with
  // `is_normalized: false` carries the unrefined number: then the plain value
  // stands and the row is not marked as refined.
  const normalized =
    isRecord(data.keyword_info_normalized_with_clickstream) &&
    data.keyword_info_normalized_with_clickstream.is_normalized !== false
      ? data.keyword_info_normalized_with_clickstream
      : null;
  const normalizedVolume = normalized ? num(normalized.search_volume) : null;
  const clickstream = normalizedVolume !== null;
  return {
    keyword,
    normalizedKeyword: normalizeSerpKeyword(keyword),
    volume: clickstream ? normalizedVolume : num(info.search_volume),
    cpc: num(info.cpc),
    competition: num(info.competition),
    difficulty: difficulty === null ? null : Math.round(difficulty),
    intent: toSearchIntent(intentInfo.main_intent),
    monthlySearches: clickstream
      ? (monthly(normalized?.monthly_searches) ?? monthly(info.monthly_searches))
      : monthly(info.monthly_searches),
    clickstream,
  };
}

/**
 * The keywords of a Labs answer. The items sit in `result[].items`; a seed
 * without results answers with `items: null`, which is an empty list, not an
 * error. Rows repeat across entries only when the provider repeats them.
 */
export function parseLabsKeywordList(payload: unknown): KeywordListAnswer {
  const rows: ProviderKeywordRow[] = [];
  let totalCount: number | null = null;
  for (const entry of resultEntries(payload)) {
    const total = num(entry.total_count);
    if (total !== null) totalCount = (totalCount ?? 0) + total;
    if (!Array.isArray(entry.items)) continue;
    for (const item of entry.items) {
      if (!isRecord(item)) continue;
      const row = labsRow(item);
      if (row) rows.push(row);
    }
  }
  return { rows, totalCount };
}

/** The Google Ads rows: `result` is the list itself. */
export function parseAdsKeywordList(payload: unknown): AdsKeywordRow[] {
  const rows: AdsKeywordRow[] = [];
  for (const entry of resultEntries(payload)) {
    const keyword =
      typeof entry.keyword === "string" ? entry.keyword.trim() : "";
    if (keyword === "") continue;
    const index = num(entry.competition_index);
    rows.push({
      keyword,
      normalizedKeyword: normalizeSerpKeyword(keyword),
      volume: num(entry.search_volume),
      cpc: num(entry.cpc),
      competition: index === null ? null : Math.round(index) / 100,
      monthlySearches: monthly(entry.monthly_searches),
    });
  }
  return rows;
}

/**
 * Keeps the first `keep` rows of a Google Ads ideas answer, in the provider's
 * order (relevance). The endpoint can return up to 20,000 rows for the price of
 * one task; the cache holds 5 MB, so the stored answer is cut to what a search
 * can show.
 */
export function trimAdsPayload(payload: unknown, keep: number): unknown {
  if (!isRecord(payload) || !Array.isArray(payload.tasks)) return payload;
  return {
    ...payload,
    tasks: payload.tasks.map((task) =>
      isRecord(task) && Array.isArray(task.result)
        ? { ...task, result: task.result.slice(0, keep) }
        : task,
    ),
  };
}
