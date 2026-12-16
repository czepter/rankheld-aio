import type {
  FindingValue,
  ScoreAreaKey,
} from "~~/shared/types/page-comparison";

/*
 * A measure is a note (`performance_annotations`) with `kind = 'measure'`.
 * These are the only values the interface and the MCP tools write; the columns
 * themselves are free text.
 */
export const MEASURE_STATUSES = [
  "suggested",
  "planned",
  "in_progress",
  "done",
  "dismissed",
] as const;
export type MeasureStatus = (typeof MEASURE_STATUSES)[number];

/** What still needs doing: counted in the sidebar and listed by default. */
export const ACTIVE_MEASURE_STATUSES = [
  "suggested",
  "planned",
  "in_progress",
] as const satisfies readonly MeasureStatus[];

/** `suggested` belongs to the MCP tools; nobody sets it in the interface. */
export const EDITABLE_MEASURE_STATUSES = [
  "planned",
  "in_progress",
  "done",
  "dismissed",
] as const satisfies readonly MeasureStatus[];
export type EditableMeasureStatus = (typeof EDITABLE_MEASURE_STATUSES)[number];

export const MEASURE_PRIORITIES = [
  "low",
  "medium",
  "high",
  "critical",
] as const;
export type MeasurePriority = (typeof MEASURE_PRIORITIES)[number];

/* Title and description are stored together as one note, which the notes page
   edits with a limit of 1000 characters. */
export const MEASURE_TITLE_MAX = 150;
export const MEASURE_DESCRIPTION_MAX = 800;

/** The earliest day a measure can be done on; Search Console has nothing older. */
export const MEASURE_MIN_DONE_ON = "2000-01-01";

/** The gap of a page comparison a measure was made from (jsonb `evidence`). */
export type MeasureEvidence = {
  source: "page_comparison";
  /** Cuid of the comparison. */
  comparisonId: string;
  /** Cuid of the tracked keyword the comparison belongs to. */
  trackedKeywordId: string;
  gapKey: string;
  area: ScoreAreaKey;
  /** When the comparison was made, as an ISO timestamp. */
  comparedAt: string;
  /** Per page, the own page first. Same order as `values`. */
  pages: { domain: string; rank: number | null }[];
  values: FindingValue[];
  /** The own page is worse than every rival; older rows do not have it. */
  ownWorse?: boolean;
};

export type MeasureEffect = {
  /** Whose clicks and position these are. */
  basis: "pages" | "keywords";
  /** 14 days before against 14 days after, as for notes. */
  clicks: {
    status:
      | "complete"
      | "partial"
      | "pending"
      | "incomplete"
      | "no-data"
      | "no-property";
    before: number | null;
    after: number | null;
    deltaPercent: number | null;
  };
  position: { before: number | null; after: number | null };
  /** First day after the 14 days, YYYY-MM-DD. */
  completeFrom: string;
};

export type MeasureDto = {
  /** Cuid. */
  id: string;
  title: string;
  description: string;
  status: MeasureStatus;
  priority: MeasurePriority | null;
  /** `trackedId` is the cuid of the tracked keyword, if there is one. */
  keywords: { text: string; trackedId: string | null }[];
  /** `pageId` is the cuid of the known page, if there is one. */
  pages: { url: string; pageId: string | null }[];
  createdAt: string;
  updatedAt: string;
  /** YYYY-MM-DD, only for `done`. */
  doneOn: string | null;
  evidence: MeasureEvidence | null;
  /** Only for `done` and only with a linked keyword or page. */
  effect: MeasureEffect | null;
};

export type MeasuresResponse = { measures: MeasureDto[] };
export type MeasureCountResponse = { count: number };
/** `created` is false when the gap already had a measure. */
export type MeasureCreateResponse = { measure: MeasureDto; created: boolean };
export type MeasureResponse = { measure: MeasureDto };

/** The measures made from a comparison's gaps, by gap key. */
export type GapMeasure = { id: string; title: string; status: MeasureStatus };
export type ComparisonMeasuresResponse = {
  measures: Record<string, GapMeasure>;
};
