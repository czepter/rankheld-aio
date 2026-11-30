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
