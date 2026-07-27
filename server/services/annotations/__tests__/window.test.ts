import { describe, expect, it } from "vitest";

import {
  ANNOTATION_TIMELINE_LIMIT,
  buildAnnotationEvaluationWindow,
  resolveAnnotationTimelineLimit,
} from "#server/services/annotations/window";

describe("annotation evaluation window", () => {
  it("builds a 14 day before and after evaluation window", () => {
    expect(
      buildAnnotationEvaluationWindow(
        "2026-06-15",
        new Date("2026-07-10T00:00:00.000Z"),
      ),
    ).toEqual({
      beforeStartDate: "2026-06-01",
      beforeEndDate: "2026-06-14",
      afterStartDate: "2026-06-16",
      afterEndDate: "2026-06-29",
      isPartial: false,
    });
  });

  it("marks recent annotations as partial when the post window is incomplete", () => {
    expect(
      buildAnnotationEvaluationWindow(
        "2026-06-15",
        new Date("2026-06-21T00:00:00.000Z"),
      ),
    ).toEqual({
      beforeStartDate: "2026-06-01",
      beforeEndDate: "2026-06-14",
      afterStartDate: "2026-06-16",
      afterEndDate: "2026-06-21",
      isPartial: true,
    });
  });

  it("caps annotation timeline requests to a bounded page size", () => {
    expect(ANNOTATION_TIMELINE_LIMIT).toBe(100);
    expect(resolveAnnotationTimelineLimit()).toBe(ANNOTATION_TIMELINE_LIMIT);
    expect(resolveAnnotationTimelineLimit(25)).toBe(25);
    expect(resolveAnnotationTimelineLimit(250)).toBe(ANNOTATION_TIMELINE_LIMIT);
    expect(resolveAnnotationTimelineLimit(0)).toBe(1);
  });
});
