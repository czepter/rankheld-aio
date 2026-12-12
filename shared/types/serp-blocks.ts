import type { SerpBlock, SerpBlockState } from "~~/shared/utils/serp-blocks";

export type SerpBlockSummary = {
  block: SerpBlock;
  /** Keywords whose SERP showed the block on `measuredOn`. */
  shown: number;
  /** Of those, the ones we are in. */
  own: number;
  /** Of those, the ones where that was not recorded. */
  unknown: number;
  /** Change of `own` against the comparison window; null without one. */
  delta: number | null;
  /** `own` per measured day of the window; null on a day it cannot be counted. */
  trend: Array<number | null>;
  /** Who else is in this block on the most keywords. */
  top: { label: string; keywords: number } | null;
};

export type SerpBlockOverview = {
  /** Newest measured day of the window; null without any measurement. */
  measuredOn: string | null;
  /** No business name is saved, so local packs cannot be judged. */
  needsBusinessName: boolean;
  /** Only blocks shown on at least one keyword, most widespread first. */
  blocks: SerpBlockSummary[];
  /** One entry per tracked keyword with a measurement, by tracked keyword id. */
  keywords: Array<{
    id: string;
    states: Record<SerpBlock, SerpBlockState>;
  }>;
};

export type GoogleBusinessNameResponse = {
  name: string | null;
  /** Own entry of the latest similar-sites blocks, offered as the name. */
  suggestion: string | null;
};
