// This test freezes
// server/api/projects/[cuid]/tracked-keywords/[id]/history.get.ts's current
// response contract exactly as it behaves today, bugs included. Sub-project 4
// moves this endpoint's queries onto the service layer; this snapshot is the
// gate that move must reproduce byte-for-byte.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeDailyQuery,
  makeGscProperty,
  makeKeywordQuery,
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedCompetitor,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

// getTrackedKeywordHistory derives `since` from a bare `new Date()`, not from
// the `range` query param directly — pinning the clock to FIXED_NOW
// (2026-07-15T12:00:00Z) is the only way to make the day-count boundary
// deterministic.
describeIntegration(
  "GET /api/projects/:cuid/tracked-keywords/:id/history characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/tracked-keywords/[id]/history.get").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/tracked-keywords/[id]/history.get")
      ).default;
    });

    it("matches the committed response contract for the default 90-day range", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "history-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "char-project-history",
            rootUrl: "https://history.example.com",
          });
          const unit = await makeSerpKeyword({
            keyword: "alpha keyword",
            normalizedKeyword: "alpha keyword",
          });
          const tracked = await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: unit.id,
            keyword: "alpha keyword",
            normalizedKeyword: "alpha keyword",
          });

          // 90-day window boundary: since = 2026-04-16. 2026-04-15 is seeded
          // to prove it's excluded (never appears in the snapshot below) —
          // it is still fetched as warm-up, so it supplies 04-16's
          // serpMovement without becoming a point of its own.
          await makeSerpRanking({
            serpKeywordId: unit.id,
            date: "2026-04-15",
            items: [
              {
                rank: 9,
                url: "https://history.example.com/alpha",
                domain: "history.example.com",
                title: "Alpha",
              },
            ],
          });
          // On the boundary — included.
          await makeSerpRanking({
            serpKeywordId: unit.id,
            date: "2026-04-16",
            items: [
              {
                rank: 6,
                url: "https://history.example.com/alpha",
                domain: "history.example.com",
                title: "Alpha",
              },
            ],
          });
          // Own domain unranked that day — exactRank must be null, not 0/undefined.
          await makeSerpRanking({
            serpKeywordId: unit.id,
            date: "2026-06-01",
            items: [
              {
                rank: 1,
                url: "https://other.example.com/x",
                domain: "other.example.com",
                title: "Other",
              },
            ],
          });
          // Measured, no matching GSC clicks that day — gscClicks must be
          // null (never 0), so the chart doesn't interpolate.
          await makeSerpRanking({
            serpKeywordId: unit.id,
            date: "2026-07-01",
            items: [
              {
                rank: 4,
                url: "https://history.example.com/alpha",
                domain: "history.example.com",
                title: "Alpha",
              },
            ],
          });
          await makeSerpRanking({
            serpKeywordId: unit.id,
            date: "2026-07-15",
            items: [
              {
                rank: 2,
                url: "https://history.example.com/alpha",
                domain: "history.example.com",
                title: "Alpha",
              },
            ],
          });

          const keywordQuery = await makeKeywordQuery({
            projectId: project.id,
            query: "alpha keyword",
            normalizedQuery: "alpha keyword",
          });
          const propertyA = await makeGscProperty({
            projectId: project.id,
            userId: owner.id,
            propertyUrl: "sc-domain:history.example.com",
          });
          await makeDailyQuery({
            propertyId: propertyA.id,
            date: "2026-04-16",
            query: keywordQuery.query,
            clicks: 3,
          });
          await makeDailyQuery({
            propertyId: propertyA.id,
            date: "2026-07-15",
            query: keywordQuery.query,
            clicks: 5,
          });

          // A different project's property, same query text and date — must
          // NOT leak into this project's clicksByDate (see the scoping
          // comment in getTrackedKeywordHistory).
          const otherOwner = await makeUser({ id: "history-other-owner" });
          const otherProject = await makeProject({
            userId: otherOwner.id,
            cuid: "char-project-history-other-tenant",
          });
          const otherProperty = await makeGscProperty({
            projectId: otherProject.id,
            userId: otherOwner.id,
          });
          await makeDailyQuery({
            propertyId: otherProperty.id,
            date: "2026-04-16",
            query: keywordQuery.query,
            clicks: 999,
          });

          await mockSession(owner.id);
          const result = await callEndpoint<{
            history: Array<Record<string, unknown>>;
          }>(handler, { params: { cuid: project.cuid, id: tracked.cuid } });

          const sorted = [...result.history].sort((a, b) =>
            String(a.date).localeCompare(String(b.date)),
          );

          expect(sorted.find((h) => h.date === "2026-04-15")).toBeUndefined();
          // Hand-check: 2026-04-16 is this project's 3 clicks, not the
          // tenant-leaked 999+3=1002 it would be if property scoping broke.
          expect(sorted.find((h) => h.date === "2026-04-16")).toMatchObject({
            exactRank: 6,
            gscClicks: 3,
          });
          expect(sorted.find((h) => h.date === "2026-06-01")).toMatchObject({
            exactRank: null,
            gscClicks: null,
          });
          expect(sorted.find((h) => h.date === "2026-07-01")).toMatchObject({
            exactRank: 4,
            gscClicks: null,
          });
          expect(sorted.find((h) => h.date === "2026-07-15")).toMatchObject({
            exactRank: 2,
            gscClicks: 5,
          });

          expect({ history: sorted }).toMatchSnapshot();
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("matches the committed response contract for an explicit 7-day range", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "history-owner-7d" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "char-project-history-7d",
            rootUrl: "https://history-7d.example.com",
          });
          const unit = await makeSerpKeyword({
            keyword: "alpha keyword",
            normalizedKeyword: "alpha keyword",
          });
          const tracked = await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: unit.id,
            keyword: "alpha keyword",
            normalizedKeyword: "alpha keyword",
          });

          // Explicit [2026-07-08, 2026-07-15] window (bounded both sides,
          // unlike the old open-ended-above "since" query) — 07-07 seeded to
          // prove it's excluded from the returned points, 07-08 is the
          // inclusive lower boundary. 07-07 is still read as warm-up, which
          // is what gives 07-08 a non-null serpMovement.
          await makeSerpRanking({
            serpKeywordId: unit.id,
            date: "2026-07-07",
            items: [
              {
                rank: 9,
                url: "https://history-7d.example.com/alpha",
                domain: "history-7d.example.com",
                title: "Alpha",
              },
            ],
          });
          await makeSerpRanking({
            serpKeywordId: unit.id,
            date: "2026-07-08",
            items: [
              {
                rank: 7,
                url: "https://history-7d.example.com/alpha",
                domain: "history-7d.example.com",
                title: "Alpha",
              },
            ],
          });

          await mockSession(owner.id);
          const result = await callEndpoint<{
            history: Array<Record<string, unknown>>;
          }>(handler, {
            params: { cuid: project.cuid, id: tracked.cuid },
            query: { startDate: "2026-07-08", endDate: "2026-07-15" },
          });

          expect(result.history).toHaveLength(1);
          expect(result.history[0]).toMatchObject({
            date: "2026-07-08",
            exactRank: 7,
            gscClicks: null,
          });

          expect(result).toMatchSnapshot();
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("adds each tracked competitor's rank per measured day", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "history-owner-rivals" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-history-rivals",
          rootUrl: "https://history-rivals.example.com",
        });
        const unit = await makeSerpKeyword({
          keyword: "rival keyword",
          normalizedKeyword: "rival keyword",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "rival keyword",
          normalizedKeyword: "rival keyword",
        });
        await makeTrackedCompetitor({
          projectId: project.id,
          domain: "rival.example.org",
          label: "Rival",
        });
        await makeTrackedCompetitor({
          projectId: project.id,
          domain: "absent.example.org",
        });
        await makeSerpRanking({
          serpKeywordId: unit.id,
          date: "2026-07-08",
          items: [
            {
              rank: 3,
              url: "https://rival.example.org/page",
              domain: "rival.example.org",
              title: "Rival",
            },
          ],
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{
          history: Array<Record<string, unknown>>;
        }>(handler, {
          params: { cuid: project.cuid, id: tracked.cuid },
          query: { startDate: "2026-07-08", endDate: "2026-07-15" },
        });

        expect(result.history[0]?.competitorRanks).toEqual([
          { domain: "rival.example.org", label: "Rival", rank: 3 },
        ]);
      });
    });

    it("returns 404 for a tracked keyword owned by a different user's project", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "history-owner-2" });
        const other = await makeUser({ id: "history-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-history-guarded",
        });
        const unit = await makeSerpKeyword({
          keyword: "guarded keyword",
          normalizedKeyword: "guarded keyword",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "guarded keyword",
          normalizedKeyword: "guarded keyword",
        });

        // Non-vacuous: dropping the ownership check would resolve the owner's
        // project (and this tracked keyword) for the intruder session.
        await mockSession(other.id);

        await expect(
          callEndpoint(handler, {
            params: { cuid: project.cuid, id: tracked.cuid },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
