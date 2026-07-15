import type { SerpKeywordDevice } from "../utils/serp-keyword-normalize";

/**
 * DTOs for the SERP rank tracker (Phase 0/1). Shared between server API handlers
 * and the Nuxt frontend so the tracked-keyword list, rankings table and keyword
 * detail all agree on shape.
 */

export type SerpFeatureFlag =
  | "featured_snippet"
  | "people_also_ask"
  | "local_pack"
  | "map"
  | "knowledge_graph"
  | "images"
  | "video"
  | "shopping"
  | "top_stories"
  | "related_searches"
  | "ai_overview"
  | "sitelinks";

export type SerpResultItem = {
  rank: number;
  url: string;
  domain: string;
  title: string;
};

export type TrackedKeywordDto = {
  id: string;
  keyword: string;
  device: SerpKeywordDevice;
  locationCode: number;
  languageCode: string;
  source: "manual" | "gsc";
  targetPageUrl: string | null;
  active: boolean;
  /** null until the first measurement postback lands. */
  position: number | null;
  /** signed change vs the previous measured day (positive = improved). */
  change: number | null;
  features: SerpFeatureFlag[];
  searchVolume: number | null;
  lastMeasuredAt: string | null;
  /** true between "added" and the first measurement — drives the pending state. */
  pending: boolean;
};

export type TrackedKeywordListResponse = {
  keywords: TrackedKeywordDto[];
};

export type CreateTrackedKeywordsRequest = {
  keywords: string[];
  device?: SerpKeywordDevice;
  locationCode?: number;
  languageCode?: string;
};

export type CreateTrackedKeywordsResponse = {
  created: number;
  skipped: number;
  keywords: TrackedKeywordDto[];
};

export type RankBucket = "top3" | "top10" | "top100" | "unranked";

export type RankingsSummary = {
  trackedCount: number;
  avgPosition: number | null;
  top3: number;
  top10: number;
  improved: number;
  declined: number;
};

export type RankingsListResponse = {
  summary: RankingsSummary;
  keywords: TrackedKeywordDto[];
};
