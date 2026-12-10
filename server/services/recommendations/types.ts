import type {
  CwvMetricStatus,
  RecommendationCard,
  RecommendationNextCheck,
  RecommendationRule,
  RecommendationSignals,
  RecommendationSource,
  RecommendationStepKey,
} from "~~/shared/types/recommendations";

/** Distinct internal pages a content page should have at least. */
export const MIN_INBOUND_LINKS = 5;

/** Open cards kept per project. */
export const MAX_OPEN_CARDS = 20;

/** Candidate queries shown per card. */
export const QUERIES_PER_CARD = 5;

/** Days of Search Console data per window. */
export const WINDOW_DAYS = 28;

/** Done cards are measured for this long after their cutoff. */
export const EFFECT_HORIZON_DAYS = 90;

/** What the audit knows of the card's URL, as far as steps judge it. */
export type AuditStepFacts =
  | { status: "none" }
  | { status: "not_fetched"; runDate: string }
  | {
      status: "ok";
      runDate: string;
      /** Check ids with a finding on this URL in the run. */
      checks: ReadonlySet<string>;
      /** `value` of the findings, by check id. */
      values: Readonly<Record<string, Record<string, unknown>>>;
      title: string | null;
      titleLength: number | null;
      h1Texts: readonly string[];
      inboundLinks: number;
      wordCount: number | null;
      /** Pages to link from, for `more-internal-links`. */
      linkSuggestions: readonly string[];
    };

/** Everything a step may look at; built by the job, never loaded by a step. */
export type StepFacts = {
  /** ISO date of the run. */
  today: string;
  pageUrl: string;
  /** Candidate query with the most possible clicks. */
  topQuery: string | null;
  serp: RecommendationSignals["serp"] | null;
  audit: AuditStepFacts;
  cwv: RecommendationSignals["cwv"];
  /** ISO date of the next scheduled audit run, when one is scheduled. */
  nextAuditDate: string | null;
};

export type StepEvaluation = {
  applies: boolean;
  params: Record<string, string | number>;
  suggestions: string[];
  nextCheck: RecommendationNextCheck | null;
  /** ISO date of the data this judgement rests on. */
  evidenceDate: string;
};

export type StepDefinition = {
  key: RecommendationStepKey;
  source: RecommendationSource;
  /** `null`: cannot be judged with the data at hand. */
  evaluate: (facts: StepFacts) => StepEvaluation | null;
};

export type RuleOutput = Omit<RecommendationRule, "section"> | null;

export type { CwvMetricStatus, RecommendationCard };
