import type { SerpFeatureFlag, SerpFeatureItem } from "./serp-rankings";
import type { CostEstimate } from "../utils/cost-estimate";
import type { SerpKeywordDevice } from "../utils/serp-keyword-normalize";
import type {
  FusedSerpRow,
  SerpPreviewDepth,
  SerpPreviewState,
} from "../utils/serp-preview";

/** What the client sends to estimate or start a preview. */
export type SerpPreviewRequestBody = {
  keyword: string;
  locationCode: number;
  languageCode: string;
  device?: SerpKeywordDevice;
  /** 10 or 100; the service refuses anything else. */
  depth?: number;
  /** 1 when left out, at most the instance maximum. */
  reads?: number;
  /** Start only: the most the caller agrees to pay. */
  maxCostUsd?: number;
  /** Instead of `maxCostUsd`, by an owner who may not see amounts. */
  confirmed?: boolean;
  /** Start only: fetch again although a stored preview is still fresh. A paid step. */
  refresh?: boolean;
};

/** A fused row with the project's own highlighting, computed when it is read. */
export type SerpPreviewRowDto = FusedSerpRow & {
  isOwn: boolean;
  isCompetitor: boolean;
  competitorLabel: string | null;
  isAggregatorDomain: boolean;
};

export type SerpPreviewDto = {
  cuid: string;
  state: SerpPreviewState;
  keyword: string;
  market: { locationCode: number; languageCode: string };
  device: SerpKeywordDevice;
  depth: SerpPreviewDepth;
  readsRequested: number;
  readsOk: number;
  readsFailed: number;
  rows: SerpPreviewRowDto[];
  features: SerpFeatureFlag[];
  featureItems: SerpFeatureItem[];
  ownDomain: string;
  /** The fused rank of the best-ranked own row; null when the own domain is not in the rows. */
  ownRank: number | null;
  competitors: { domain: string; label: string | null }[];
  /**
   * What the project was charged for the posted reads. Null when the instance
   * hides amounts from owners (`spend.ownersSeeAmounts`).
   */
  chargedUsd: number | null;
  /** The rows are fused from the reads that arrived so far; a read is still open. */
  provisional: boolean;
  /** Why a failed preview has no result (`not_posted`, `start_failed`, `no_reads`); null otherwise. */
  failureReason: string | null;
  /**
   * True for a stored result that is still inside its lifetime: opening it
   * again is free. False while pending, after expiry and for a failed preview.
   */
  cached: boolean;
  /** A finished preview older than its lifetime: the rows stay readable. */
  expired: boolean;
  createdAt: string;
  completedAt: string | null;
  expiresAt: string | null;
};

export type SerpPreviewListItemDto = {
  cuid: string;
  keyword: string;
  market: { locationCode: number; languageCode: string };
  device: SerpKeywordDevice;
  depth: SerpPreviewDepth;
  state: SerpPreviewState;
  readsRequested: number;
  readsOk: number;
  createdAt: string;
  completedAt: string | null;
};

export type SerpPreviewEstimateDto = CostEstimate & {
  /** A stored or pending preview answers the request: nothing would be posted. */
  cached: boolean;
  /** The preview that answers it, when there is one. */
  previewCuid: string | null;
  /** Most reads the instance allows (1 to 3). */
  maxReads: number;
};

export type StartSerpPreviewDto = {
  /** 201 for a new pending preview, 200 for a stored or pending one. */
  created: boolean;
  /** The stored preview answered the request (no task was posted). */
  cached: boolean;
  preview: SerpPreviewDto;
};
