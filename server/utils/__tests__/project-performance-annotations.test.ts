import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  db: {
    select: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    insert: vi.fn(),
    transaction: vi.fn(),
  },
}));

vi.mock("#server/db", () => dbMock);

import {
  ANNOTATION_TIMELINE_LIMIT,
  buildAnnotationEvaluationWindow,
  buildAnnotationResponse,
  buildAnnotationTimelineSummary,
  buildAnnotationTimelineItemsFromDailyRows,
  buildAnnotationTimelineItem,
  calculatePositionDelta,
  createProjectAnnotationForUser,
  normalizeAnnotationLinks,
  resolveAnnotationTimelineLimit,
  summarizeAnnotationStatus,
  updateProjectAnnotationForUser,
} from "#server/utils/project-performance-annotations";

describe("project performance annotations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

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
    expect(buildAnnotationEvaluationWindow("2026-06-15", "2026-07-10")).toEqual(
      {
        beforeStartDate: "2026-06-01",
        beforeEndDate: "2026-06-14",
        afterStartDate: "2026-06-16",
        afterEndDate: "2026-06-29",
        isPartial: false,
      },
    );
  });

  it("marks recent annotations as partial when the post window is incomplete", () => {
    expect(buildAnnotationEvaluationWindow("2026-06-15", "2026-06-21")).toEqual(
      {
        beforeStartDate: "2026-06-01",
        beforeEndDate: "2026-06-14",
        afterStartDate: "2026-06-16",
        afterEndDate: "2026-06-21",
        isPartial: true,
      },
    );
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

  it("updates annotation row and replaces links inside a transaction", async () => {
    const rootDb = dbMock.db;
    const transactionDb = {
      update: vi.fn(),
      delete: vi.fn(),
      insert: vi.fn(),
    };
    const projectLimit = vi.fn(async () => [{ id: 17 }]);
    const projectWhere = vi.fn(() => ({ limit: projectLimit }));
    const projectFrom = vi.fn(() => ({ where: projectWhere }));

    rootDb.select.mockReturnValue({ from: projectFrom });
    rootDb.transaction.mockImplementation(async (callback) =>
      callback(transactionDb),
    );

    const updateReturning = vi.fn(async () => [
      {
        id: 23,
        cuid: "annotation_cuid",
        date: "2026-06-15",
        note: "updated note",
        createdAt: new Date("2026-06-15T08:30:00.000Z"),
      },
    ]);
    const updateWhere = vi.fn(() => ({ returning: updateReturning }));
    const updateSet = vi.fn(() => ({ where: updateWhere }));
    transactionDb.update.mockReturnValue({ set: updateSet });

    transactionDb.delete.mockReturnValue({
      where: vi.fn(async () => undefined),
    });

    const insertKeywordsOnConflict = vi.fn(async () => undefined);
    const insertKeywordValues = vi.fn(() => ({
      onConflictDoNothing: insertKeywordsOnConflict,
    }));
    const insertPagesOnConflict = vi.fn(async () => undefined);
    const insertPageValues = vi.fn(() => ({
      onConflictDoNothing: insertPagesOnConflict,
    }));
    transactionDb.insert
      .mockReturnValueOnce({ values: insertKeywordValues })
      .mockReturnValueOnce({ values: insertPageValues });

    const result = await updateProjectAnnotationForUser({
      annotationCuid: "annotation_cuid",
      date: "2026-06-15",
      keywords: ["rank tracker"],
      note: "updated note",
      pages: ["/features/position-tracking"],
      projectCuid: "project_cuid",
      userId: "user_1",
    });

    expect(result).toMatchObject({
      id: "annotation_cuid",
      date: "2026-06-15",
      note: "updated note",
      keywords: ["rank tracker"],
      pages: ["/features/position-tracking"],
    });
    expect(rootDb.transaction).toHaveBeenCalledTimes(1);
    expect(transactionDb.update).toHaveBeenCalledTimes(1);
    expect(transactionDb.delete).toHaveBeenCalledTimes(2);
    expect(transactionDb.insert).toHaveBeenCalledTimes(2);
    expect(rootDb.update).not.toHaveBeenCalled();
    expect(rootDb.delete).not.toHaveBeenCalled();
    expect(rootDb.insert).not.toHaveBeenCalled();
  });

  it("creates annotation row and links inside a transaction", async () => {
    const rootDb = dbMock.db;
    const transactionDb = {
      insert: vi.fn(),
    };
    const projectLimit = vi.fn(async () => [{ id: 17 }]);
    const projectWhere = vi.fn(() => ({ limit: projectLimit }));
    const projectFrom = vi.fn(() => ({ where: projectWhere }));

    rootDb.select.mockReturnValue({ from: projectFrom });
    rootDb.transaction.mockImplementation(async (callback) =>
      callback(transactionDb),
    );

    const annotationReturning = vi.fn(async () => [
      {
        id: 31,
        cuid: "annotation_new",
        date: "2026-06-16",
        note: "new note",
        createdAt: new Date("2026-06-16T08:30:00.000Z"),
      },
    ]);
    const annotationValues = vi.fn(() => ({ returning: annotationReturning }));
    const insertKeywordsOnConflict = vi.fn(async () => undefined);
    const insertKeywordValues = vi.fn(() => ({
      onConflictDoNothing: insertKeywordsOnConflict,
    }));
    const insertPagesOnConflict = vi.fn(async () => undefined);
    const insertPageValues = vi.fn(() => ({
      onConflictDoNothing: insertPagesOnConflict,
    }));
    transactionDb.insert
      .mockReturnValueOnce({ values: annotationValues })
      .mockReturnValueOnce({ values: insertKeywordValues })
      .mockReturnValueOnce({ values: insertPageValues });

    const result = await createProjectAnnotationForUser({
      date: "2026-06-16",
      keywords: ["rank tracker"],
      note: "new note",
      pages: ["/features/position-tracking"],
      projectCuid: "project_cuid",
      userId: "user_1",
    });

    expect(result).toMatchObject({
      id: "annotation_new",
      date: "2026-06-16",
      note: "new note",
      keywords: ["rank tracker"],
      pages: ["/features/position-tracking"],
    });
    expect(rootDb.transaction).toHaveBeenCalledTimes(1);
    expect(transactionDb.insert).toHaveBeenCalledTimes(3);
    expect(rootDb.insert).not.toHaveBeenCalled();
  });

  it("caps annotation timeline requests to a bounded page size", () => {
    expect(ANNOTATION_TIMELINE_LIMIT).toBe(100);
    expect(resolveAnnotationTimelineLimit()).toBe(ANNOTATION_TIMELINE_LIMIT);
    expect(resolveAnnotationTimelineLimit(25)).toBe(25);
    expect(resolveAnnotationTimelineLimit(250)).toBe(ANNOTATION_TIMELINE_LIMIT);
    expect(resolveAnnotationTimelineLimit(0)).toBe(1);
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
      today: "2026-07-10",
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
