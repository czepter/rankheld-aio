import { describe, expect, it } from "vitest";

import {
  buildAnnotationResponse,
  buildAnnotationTimelineItem,
  buildAnnotationTimelineItemsFromDailyRows,
  buildAnnotationTimelineSummary,
  calculatePositionDelta,
  normalizeAnnotationLinks,
  summarizeAnnotationStatus,
} from "#server/services/annotations/presentation";
import { ANNOTATION_TIMELINE_LIMIT } from "#server/services/annotations/window";

describe("annotation presentation helpers", () => {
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

  it("builds the normalized annotation response shape", () => {
    expect(
      buildAnnotationResponse(
        {
          id: 7,
          cuid: "annotation_cuid",
          date: "2026-06-15",
          note: "posits aktualisiert",
          kind: "measure",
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
      kind: "measure",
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
          kind: "note",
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

  it("separates total annotation count from returned timeline count", () => {
    expect(
      buildAnnotationTimelineSummary({
        items: [
          buildAnnotationTimelineItem({
            annotation: {
              id: "annotation_1",
              date: "2026-06-15",
              note: "Positive change",
              keywords: ["rank tracker"],
              pages: [],
              kind: "note",
              createdAt: "2026-06-15T08:30:00.000Z",
            },
            isPartial: false,
            keywordMetrics: [
              {
                target: "rank tracker",
                beforePosition: 10,
                afterPosition: 5,
                currentPosition: 5,
                beforeClicks: 10,
                afterClicks: 15,
              },
            ],
            pageMetrics: [],
          }),
        ],
        limit: 100,
        total: 138,
      }),
    ).toEqual({
      total: 138,
      returned: 1,
      limit: 100,
      hasMore: true,
      positive: 1,
      withoutRanking: 0,
    });
  });

  it("builds timeline metrics from batched daily rows for production-sized annotation sets", () => {
    const annotations = Array.from(
      { length: ANNOTATION_TIMELINE_LIMIT },
      (_, index) =>
        buildAnnotationResponse(
          {
            id: index + 1,
            cuid: `annotation_${index + 1}`,
            date: "2026-06-15",
            note: `Annotation ${index + 1}`,
            kind: "note",
            createdAt: "2026-06-15T08:30:00.000Z",
          },
          [`keyword ${index + 1}`],
          [`https://example.com/page-${index + 1}`],
        ),
    );

    const keywordRows = annotations.flatMap((annotation, index) => [
      {
        target: annotation.keywords[0]!,
        date: "2026-06-10",
        clicks: 10,
        impressions: 100,
        position: 12 + index,
      },
      {
        target: annotation.keywords[0]!,
        date: "2026-06-20",
        clicks: 20,
        impressions: 100,
        position: 8 + index,
      },
    ]);
    const pageRows = annotations.flatMap((annotation, index) => [
      {
        target: annotation.pages[0]!,
        date: "2026-06-10",
        clicks: 5,
        impressions: 100,
        position: 20 + index,
      },
      {
        target: annotation.pages[0]!,
        date: "2026-06-20",
        clicks: 15,
        impressions: 100,
        position: 16 + index,
      },
    ]);

    const items = buildAnnotationTimelineItemsFromDailyRows({
      annotations,
      keywordRows,
      pageRows,
      now: new Date("2026-07-10T00:00:00.000Z"),
    });

    expect(items).toHaveLength(ANNOTATION_TIMELINE_LIMIT);
    expect(items[0]).toMatchObject({
      id: "annotation_1",
      summary: {
        status: "rankt",
        averagePosition: 12,
        positionDelta: 4,
      },
      keywordDetails: [
        {
          value: "keyword 1",
          position: 8,
          positionDelta: 4,
          clicksDeltaPercent: 100,
        },
      ],
      pageDetails: [
        {
          value: "https://example.com/page-1",
          position: 16,
          positionDelta: 4,
          clicksDeltaPercent: 200,
        },
      ],
    });
  });
});
