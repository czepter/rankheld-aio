import type {
  SerpFeatureFlag,
  SerpResultItem,
} from "~~/shared/types/serp-rankings";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";

/**
 * Provider-agnostic SERP + search-volume interfaces (see docs/superpowers/specs/
 * 2026-07-15-dataforseo-serp-provider-design.md §3). Everything above these
 * interfaces (hypertable writes, UI, alerts) stays vendor-neutral so a second
 * backend (self-scrape) can be swapped in without touching callers.
 *
 * Standard queue + postback only — NO live endpoint (decision in the spec).
 */

export type SerpFetchInput = {
  /** = normalizedKeyword; the technical unit is the fetch target, not a project. */
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: SerpKeywordDevice;
  /** 10 | 20 | 100 — the cost lever. Only 100 when competitor tracking is on. */
  depth: number;
  /** reconciliation tag: `${runCuid}:${serpKeywordId}` */
  tag: string;
};

export type SerpResult = {
  tag: string;
  items: SerpResultItem[];
  features: SerpFeatureFlag[];
  resultCount: number;
  providerTaskId: string | null;
  /** actual DataForSEO charge for this task, in USD; 0 if the field is absent. */
  cost: number;
};

export type VolumeFetchInput = {
  keyword: string; // = normalizedKeyword
  locationCode: number;
  languageCode: string;
};

export type VolumeResult = {
  keyword: string;
  locationCode: number | null;
  languageCode: string | null;
  searchVolume: number | null;
  cpc: number | null;
  competitionIndex: number | null;
  monthlySearches: { year: number; month: number; searchVolume: number }[];
};

export interface SerpProvider {
  /** Standard task_post; returns one entry per input in request order, null where DataForSEO omitted an id for that slot. */
  enqueue(inputs: SerpFetchInput[]): Promise<{ providerTaskId: string | null }[]>;
  /** Normalize a single postback task result into a SerpResult. */
  parse(payload: unknown): SerpResult;
}

export interface KeywordVolumeProvider {
  enqueueVolume(
    inputs: VolumeFetchInput[],
  ): Promise<{ providerTaskId: string }[]>;
  parseVolume(payload: unknown): VolumeResult[];
}
