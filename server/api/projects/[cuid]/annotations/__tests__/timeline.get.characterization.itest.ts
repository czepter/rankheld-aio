import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  gscDailyPage,
  gscDailyQuery,
  performanceAnnotationKeywords,
  performanceAnnotationPages,
  performanceAnnotations,
} from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

// The endpoint calls loadProjectAnnotationTimeline({ projectId }) with no
// `today` override, so buildAnnotationEvaluationWindow's default
// `isoDay(new Date())` is what draws the before/after window boundary. It
// must be pinned or this suite drifts as FIXED_NOW ages relative to the real
// wall clock — see index.characterization.itest.ts for the identical
// rationale.
const TODAY = "2026-07-15";

async function insertAnnotation(input: {
  cuid: string;
  projectId: number;
  userId: string;
  date: string;
  note: string;
  keywords?: string[];
  pages?: string[];
}) {
  const [row] = await db
    .insert(performanceAnnotations)
    .values({
      cuid: input.cuid,
      projectId: input.projectId,
      userId: input.userId,
      date: input.date,
      note: input.note,
    })
    .returning({ id: performanceAnnotations.id });

  const annotationId = row!.id;

  if (input.keywords?.length) {
    await db
      .insert(performanceAnnotationKeywords)
      .values(input.keywords.map((keyword) => ({ annotationId, keyword })));
  }
  if (input.pages?.length) {
    await db
      .insert(performanceAnnotationPages)
      .values(input.pages.map((page) => ({ annotationId, page })));
  }

  return annotationId;
}

async function insertDailyQuery(input: {
  propertyId: number;
  date: string;
  query: string;
  clicks: number;
  impressions: number;
  position: number;
}) {
  await db.insert(gscDailyQuery).values({
    projectGscPropertyId: input.propertyId,
    date: input.date,
    query: input.query,
    clicks: input.clicks,
    impressions: input.impressions,
    ctr: input.impressions > 0 ? input.clicks / input.impressions : 0,
    position: input.position,
    fetchedAt: FIXED_NOW,
  });
}

async function insertDailyPage(input: {
  propertyId: number;
  date: string;
  pageUrl: string;
  clicks: number;
  impressions: number;
  position: number;
}) {
  await db.insert(gscDailyPage).values({
    projectGscPropertyId: input.propertyId,
    date: input.date,
    pageUrl: input.pageUrl,
    clicks: input.clicks,
    impressions: input.impressions,
    ctr: input.impressions > 0 ? input.clicks / input.impressions : 0,
    position: input.position,
    fetchedAt: FIXED_NOW,
  });
}

describeIntegration(
  "GET /api/projects/[cuid]/annotations/timeline characterization",
  () => {
    let handler: typeof import(
      "#server/api/projects/[cuid]/annotations/timeline.get"
    ).default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/annotations/timeline.get")
      ).default;
    });

    it("matches the committed response contract: partial vs. full evaluation windows, ordering and rollup", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "timeline-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "timeline-project",
          });
          const property = await makeGscProperty({
            projectId: project.id,
            userId: owner.id,
          });

          // Annotation A: date 2026-07-10. after-window would run through
          // 2026-07-24 (D+14) but `today` (2026-07-15) truncates it to
          // 2026-07-11..2026-07-15 — a PARTIAL window.
          await insertAnnotation({
            cuid: "timeline-a",
            projectId: project.id,
            userId: owner.id,
            date: "2026-07-10",
            note: "Gadgets push",
            keywords: ["gadgets"],
            pages: ["/gadgets"],
          });
          // before window: 2026-06-26..2026-07-09
          await insertDailyQuery({
            propertyId: property.id,
            date: "2026-07-01",
            query: "gadgets",
            clicks: 20,
            impressions: 200,
            position: 15.0,
          });
          // after window: 2026-07-11..2026-07-15
          await insertDailyQuery({
            propertyId: property.id,
            date: "2026-07-12",
            query: "gadgets",
            clicks: 30,
            impressions: 200,
            position: 10.0,
          });
          // Outside the after window (2026-07-16) — must be excluded, proving
          // the window end is bounded by `today`, not by D+14.
          await insertDailyQuery({
            propertyId: property.id,
            date: "2026-07-16",
            query: "gadgets",
            clicks: 999,
            impressions: 200,
            position: 1.0,
          });
          await insertDailyPage({
            propertyId: property.id,
            date: "2026-07-02",
            pageUrl: "/gadgets",
            clicks: 5,
            impressions: 50,
            position: 20.0,
          });
          await insertDailyPage({
            propertyId: property.id,
            date: "2026-07-13",
            pageUrl: "/gadgets",
            clicks: 8,
            impressions: 50,
            position: 18.0,
          });

          // Annotation B: date 2026-06-20. after-window (D+14 = 2026-07-04)
          // fully elapses before `today` — a FULL (non-partial) window.
          await insertAnnotation({
            cuid: "timeline-b",
            projectId: project.id,
            userId: owner.id,
            date: "2026-06-20",
            note: "Widgets push",
            keywords: ["widgets"],
            pages: ["/widgets"],
          });
          // before window: 2026-06-06..2026-06-19
          await insertDailyQuery({
            propertyId: property.id,
            date: "2026-06-10",
            query: "widgets",
            clicks: 100,
            impressions: 1000,
            position: 8.0,
          });
          // just before the before-window start (2026-06-05) — excluded.
          await insertDailyQuery({
            propertyId: property.id,
            date: "2026-06-05",
            query: "widgets",
            clicks: 999,
            impressions: 1000,
            position: 1.0,
          });
          // after window: 2026-06-21..2026-07-04
          await insertDailyQuery({
            propertyId: property.id,
            date: "2026-06-25",
            query: "widgets",
            clicks: 150,
            impressions: 1000,
            position: 5.0,
          });
          await insertDailyPage({
            propertyId: property.id,
            date: "2026-06-12",
            pageUrl: "/widgets",
            clicks: 40,
            impressions: 500,
            position: 12.0,
          });
          await insertDailyPage({
            propertyId: property.id,
            date: "2026-06-28",
            pageUrl: "/widgets",
            clicks: 60,
            impressions: 500,
            position: 9.0,
          });

          // Annotation C: no keyword/page links at all — the "kein Ranking"
          // (no targets) branch.
          await insertAnnotation({
            cuid: "timeline-c",
            projectId: project.id,
            userId: owner.id,
            date: "2026-05-01",
            note: "Untargeted note",
          });

          await mockSession(owner.id);
          const result = await callEndpoint<{
            annotations: Array<Record<string, unknown>>;
            summary: unknown;
          }>(handler, {
            params: { cuid: "timeline-project" },
          });

          // createdAt comes from Postgres's now(), which fake-timers cannot
          // pin (only the JS Date global is faked) — normalize it so the
          // snapshot doesn't drift with the wall clock the suite runs under.
          expect({
            ...result,
            annotations: result.annotations.map((annotation) => ({
              ...annotation,
              createdAt: "<created-date>",
            })),
          }).toMatchSnapshot();

          // Recomputed by hand:
          // A: keyword positionDelta = 15 - 10 = 5.0; page positionDelta =
          //    20 - 18 = 2.0; averagePosition = avg(10, 18) = 14.0;
          //    summary.positionDelta = avg(5.0, 2.0) = 3.5; isPartial: true.
          // B: keyword positionDelta = 8 - 5 = 3.0; page positionDelta =
          //    12 - 9 = 3.0; averagePosition = avg(5, 9) = 7.0;
          //    summary.positionDelta = 3.0; isPartial: false.
          const annotations = (
            result as {
              annotations: Array<{
                id: string;
                summary: { positionDelta: number | null; isPartial: boolean };
              }>;
            }
          ).annotations;
          const a = annotations.find((item) => item.id === "timeline-a")!;
          const b = annotations.find((item) => item.id === "timeline-b")!;
          expect(a.summary.positionDelta).toBe(3.5);
          expect(a.summary.isPartial).toBe(true);
          expect(b.summary.positionDelta).toBe(3.0);
          expect(b.summary.isPartial).toBe(false);

          const summary = (
            result as {
              summary: {
                total: number;
                returned: number;
                hasMore: boolean;
                positive: number;
                withoutRanking: number;
              };
            }
          ).summary;
          expect(summary).toEqual({
            total: 3,
            returned: 3,
            limit: 100,
            hasMore: false,
            positive: 2,
            withoutRanking: 1,
          });
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps the fixed clock assumption valid", () => {
      expect(FIXED_NOW.toISOString().slice(0, 10)).toBe(TODAY);
    });

    it("orders by date descending; a `limit` query param has no effect (the endpoint never reads it)", async () => {
      // The handler calls loadProjectAnnotationTimeline({ projectId }) only —
      // it never forwards getQuery(event).limit, so resolveAnnotationTimelineLimit
      // always falls back to ANNOTATION_TIMELINE_LIMIT (100) regardless of what
      // the caller sends. This pins that current (possibly surprising)
      // behavior so a future refactor that starts wiring the query through
      // is a deliberate, visible change rather than an accident.
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "timeline-limit-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "timeline-limit-project",
          });

          await insertAnnotation({
            cuid: "timeline-limit-oldest",
            projectId: project.id,
            userId: owner.id,
            date: "2026-05-01",
            note: "Oldest",
          });
          await insertAnnotation({
            cuid: "timeline-limit-newest",
            projectId: project.id,
            userId: owner.id,
            date: "2026-07-01",
            note: "Newest",
          });

          await mockSession(owner.id);
          const result = await callEndpoint<{
            annotations: Array<{ id: string }>;
            summary: { total: number; returned: number; hasMore: boolean };
          }>(handler, {
            params: { cuid: "timeline-limit-project" },
            query: { limit: "1" },
          });

          expect(result.annotations.map((a) => a.id)).toEqual([
            "timeline-limit-newest",
            "timeline-limit-oldest",
          ]);
          expect(result.summary.total).toBe(2);
          expect(result.summary.returned).toBe(2);
          expect(result.summary.hasMore).toBe(false);
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("refuses a project owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "timeline-404-owner" });
        const intruder = await makeUser({ id: "timeline-404-intruder" });
        await makeProject({ userId: owner.id, cuid: "timeline-404-project" });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            params: { cuid: "timeline-404-project" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
