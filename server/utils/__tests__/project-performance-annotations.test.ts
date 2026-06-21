import { describe, expect, it } from "vitest";

import {
  buildAnnotationEvaluationWindow,
  buildAnnotationResponse,
  buildAnnotationTimelineItem,
  calculatePositionDelta,
  normalizeAnnotationLinks,
  summarizeAnnotationStatus,
} from "#server/utils/project-performance-annotations";

describe("project performance annotations", () => {
  it("normalizes annotation links from comma and newline separated values", () => {
    expect(
      normalizeAnnotationLinks([
        " rank tracker, seo monitor ",
        "rank tracker\nranking api",
        "",
      ]),
    ).toEqual(["rank tracker", "seo monitor", "ranking api"]);
  });

  it("calculates position deltas with SEO-positive direction", () => {
    expect(calculatePositionDelta(12.1, 5.2)).toBe(6.9);
    expect(calculatePositionDelta(4, 9.25)).toBe(-5.3);
    expect(calculatePositionDelta(null, 7)).toBeNull();
    expect(calculatePositionDelta(7, null)).toBeNull();
  });

  it("summarizes annotation status from ranking target coverage", () => {
    expect(summarizeAnnotationStatus(3, 3)).toBe("rankt");
    expect(summarizeAnnotationStatus(3, 1)).toBe("teilweise");
    expect(summarizeAnnotationStatus(3, 0)).toBe("kein Ranking");
    expect(summarizeAnnotationStatus(0, 0)).toBe("kein Ranking");
  });

  it("builds a 14 day before and after evaluation window", () => {
    expect(
      buildAnnotationEvaluationWindow("2026-06-15", "2026-07-10"),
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
      buildAnnotationEvaluationWindow("2026-06-15", "2026-06-21"),
    ).toEqual({
      beforeStartDate: "2026-06-01",
      beforeEndDate: "2026-06-14",
      afterStartDate: "2026-06-16",
      afterEndDate: "2026-06-21",
      isPartial: true,
    });
  });

  it("builds the normalized annotation response shape", () => {
    expect(
      buildAnnotationResponse(
        {
          id: 7,
          cuid: "annotation_cuid",
          date: "2026-06-15",
          note: "posits aktualisiert",
          createdAt: new Date("2026-06-15T08:30:00.000Z"),
        },
        ["rank tracker"],
        ["/features/position-tracking"],
      ),
    ).toEqual({
      id: "annotation_cuid",
      date: "2026-06-15",
      note: "posits aktualisiert",
      keywords: ["rank tracker"],
      pages: ["/features/position-tracking"],
      createdAt: "2026-06-15T08:30:00.000Z",
    });
  });

  it("builds compact timeline summaries with separated keyword and page details", () => {
    expect(
      buildAnnotationTimelineItem({
        annotation: {
          id: "annotation_cuid",
          date: "2026-06-15",
          note: "Keyword-Set aktualisiert",
          keywords: ["rank tracker", "ranking api"],
          pages: ["/features/position-tracking"],
          createdAt: "2026-06-15T08:30:00.000Z",
        },
        isPartial: false,
        keywordMetrics: [
          {
            target: "rank tracker",
            beforePosition: 12.1,
            afterPosition: 5.2,
            currentPosition: 4.8,
            beforeClicks: 10,
            afterClicks: 18,
          },
          {
            target: "ranking api",
            beforePosition: null,
            afterPosition: null,
            currentPosition: null,
            beforeClicks: 0,
            afterClicks: 0,
          },
        ],
        pageMetrics: [
          {
            target: "/features/position-tracking",
            beforePosition: 18,
            afterPosition: 12,
            currentPosition: 11.5,
            beforeClicks: 25,
            afterClicks: 35,
          },
        ],
      }),
    ).toMatchObject({
      id: "annotation_cuid",
      targetSummary: {
        keywordCount: 2,
        pageCount: 1,
        label: "1 Page · 2 Keywords",
      },
      summary: {
        status: "teilweise",
        averagePosition: 8.6,
        positionDelta: 6.5,
        isPartial: false,
      },
      keywordDetails: [
        {
          value: "rank tracker",
          status: "rankt",
          position: 5.2,
          positionDelta: 6.9,
          clicksDeltaPercent: 80,
        },
        {
          value: "ranking api",
          status: "kein Ranking",
          position: null,
          positionDelta: null,
        },
      ],
      pageDetails: [
        {
          value: "/features/position-tracking",
          status: "rankt",
          position: 12,
          positionDelta: 6,
          clicksDeltaPercent: 40,
        },
      ],
    });
  });
});
