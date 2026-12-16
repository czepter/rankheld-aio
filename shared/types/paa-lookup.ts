import type { SerpFeatureItem } from "./serp-rankings";
import type { SerpKeywordDevice } from "../utils/serp-keyword-normalize";

/** One question of a "people also ask" lookup, as the tools and the page get it. */
export type PaaLookupQuestion = {
  question: string;
  /** The answering page; null when the question was not opened or named none. */
  source: {
    domain: string | null;
    url: string | null;
    title: string | null;
  } | null;
  /** Whether that page is the project's; null when the source is unknown. */
  ownSource: boolean | null;
  /** The answer text Google showed; null when the question was not opened. */
  answer: string | null;
  otherSources: NonNullable<SerpFeatureItem["otherSources"]>;
};

/** What was asked of one lookup; reopening peeks the stored answer with it. */
export type PaaLookupParams = {
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: SerpKeywordDevice;
  clickDepth: number;
};

/** A lookup that has an answer to show: fresh from the provider, or stored. */
export type PaaLookupShown = PaaLookupParams & {
  status: "ok";
  searchCuid: string | null;
  locationName: string | null;
  questions: PaaLookupQuestion[];
  cached: boolean;
  /** The stored answer is past its cache time. */
  stale?: boolean;
  fetchedAt: string;
  /** Null while owners may not see amounts. */
  paidUsd?: number | null;
  costUsd?: number | null;
};

/** The stored answer is gone; fetching again costs. */
export type PaaLookupExpired = PaaLookupParams & {
  status: "expired";
  searchCuid: string;
};
