/**
 * Shared types for the annotations service group. Relocated unchanged from
 * server/utils/project-performance-annotations.ts (sub-project 3, Task 3) —
 * see that module's git history for prior shape/behavior.
 */

export const ANNOTATION_TIMELINE_LIMIT = 100;

export type AnnotationStatus = "rankt" | "teilweise" | "kein Ranking";

export type AnnotationRow = {
  id: number;
  cuid: string;
  date: string;
  note: string;
  kind: string;
  createdAt: Date | string;
};

export type AnnotationResponse = {
  id: string;
  date: string;
  note: string;
  keywords: string[];
  pages: string[];
  /** Stored note type, such as "note" or "measure". Read-only over REST. */
  kind: string;
  createdAt: string;
};

export type AnnotationEvaluationWindow = {
  beforeStartDate: string;
  beforeEndDate: string;
  afterStartDate: string;
  afterEndDate: string;
  isPartial: boolean;
};

export type AnnotationTargetMetric = {
  afterClicks: number;
  afterPosition: number | null;
  beforeClicks: number;
  beforePosition: number | null;
  currentPosition: number | null;
  target: string;
};

export type AnnotationTimelineDailyRow = {
  clicks: number;
  date: string;
  impressions: number;
  position: number | null;
  target: string;
};

export type AnnotationTimelineTarget = {
  clicksDeltaPercent: number | null;
  position: number | null;
  positionDelta: number | null;
  status: AnnotationStatus;
  value: string;
};

export type AnnotationTimelineItem = AnnotationResponse & {
  isExpanded?: boolean;
  keywordDetails: AnnotationTimelineTarget[];
  pageDetails: AnnotationTimelineTarget[];
  summary: {
    averagePosition: number | null;
    isPartial: boolean;
    positionDelta: number | null;
    status: AnnotationStatus;
  };
  targetSummary: {
    keywordCount: number;
    label: string;
    pageCount: number;
  };
};

/** Property clicks of the 14 days before and after a note. */
export type AnnotationClicksWindow = {
  status:
    | "complete"
    | "partial"
    | "pending"
    | "incomplete"
    | "no-data"
    | "no-property";
  /**
   * Sum, only if all 14 days are stored and final. For "partial" the sum of
   * the same number of days as `afterFinalDays` directly before the note.
   */
  before: number | null;
  /**
   * Sum, only if the status is "complete". For "partial" the sum of the final
   * days after the note.
   */
  after: number | null;
  /** Only if "complete" or "partial" and `before` is above 0. */
  deltaPercent: number | null;
  beforeDaysWithData: number;
  afterDaysWithData: number;
  /** Stored days after the note that will not change any more. */
  afterFinalDays: number;
  /**
   * D−14..D+14, one entry per day; null is a day without a stored row. Empty
   * for "no-property" and "no-data".
   */
  daily: Array<{ date: string; clicks: number | null }>;
};

export type AnnotationTimelineEntry = AnnotationTimelineItem & {
  clicksWindow: AnnotationClicksWindow;
};

export type LoadAnnotationsOptions = {
  endDate?: string | null;
  keyword?: string | null;
  page?: string | null;
  startDate?: string | null;
};

export type LoadTimelineOptions = {
  limit?: number | null;
};

export type UpdateAnnotationInput = {
  date: string;
  keywords: string[];
  note: string;
  pages: string[];
};

export type CreateAnnotationInput = {
  date: string;
  keywords: string[];
  note: string;
  pages: string[];
};
