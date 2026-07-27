import {
  ANNOTATION_TIMELINE_LIMIT,
  type AnnotationEvaluationWindow,
  type AnnotationResponse,
} from "#server/services/annotations/types";

export { ANNOTATION_TIMELINE_LIMIT };

/**
 * Pure date-window helpers relocated unchanged from
 * server/utils/project-performance-annotations.ts (sub-project 3, Task 3),
 * except that every function accepting "today" now accepts the injected
 * clock `now: Date = new Date()` instead — matching
 * server/services/projects/list.ts and server/services/performance/overview.ts.
 * The wall-clock default preserves production behavior exactly; only tests
 * that pass an explicit `now` can disagree with the real calendar day.
 */

export function isoDate(value: Date | string) {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

export function dateFromIso(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

export function isoDay(value: Date) {
  return value.toISOString().slice(0, 10);
}

export function shiftIsoDate(value: string, days: number) {
  const date = dateFromIso(value);
  date.setUTCDate(date.getUTCDate() + days);
  return isoDay(date);
}

export function minIsoDate(left: string, right: string) {
  return left <= right ? left : right;
}

export function maxIsoDate(left: string, right: string) {
  return left >= right ? left : right;
}

export function resolveAnnotationTimelineLimit(value?: number | null) {
  if (value === null || value === undefined) return ANNOTATION_TIMELINE_LIMIT;
  if (!Number.isFinite(value)) return ANNOTATION_TIMELINE_LIMIT;
  return Math.min(ANNOTATION_TIMELINE_LIMIT, Math.max(1, Math.trunc(value)));
}

export function buildAnnotationEvaluationWindow(
  annotationDate: string,
  now: Date = new Date(),
): AnnotationEvaluationWindow {
  const today = isoDay(now);
  const afterWindowEnd = shiftIsoDate(annotationDate, 14);
  const afterEndDate = minIsoDate(afterWindowEnd, today);

  return {
    beforeStartDate: shiftIsoDate(annotationDate, -14),
    beforeEndDate: shiftIsoDate(annotationDate, -1),
    afterStartDate: shiftIsoDate(annotationDate, 1),
    afterEndDate,
    isPartial: afterEndDate < afterWindowEnd,
  };
}

/**
 * The overall [start, end] daily range needed to cover every annotation's
 * before/after evaluation window, so the caller can fetch GSC daily rows in
 * one bounded query per target type instead of one per annotation.
 */
export function resolveTimelineDailyRange(
  annotations: AnnotationResponse[],
  now: Date = new Date(),
) {
  let startDate: string | null = null;
  let endDate: string | null = null;

  for (const annotation of annotations) {
    const window = buildAnnotationEvaluationWindow(annotation.date, now);
    startDate =
      startDate === null
        ? window.beforeStartDate
        : minIsoDate(startDate, window.beforeStartDate);
    endDate =
      endDate === null
        ? window.afterEndDate
        : maxIsoDate(endDate, window.afterEndDate);
  }

  return startDate && endDate ? { startDate, endDate } : null;
}
