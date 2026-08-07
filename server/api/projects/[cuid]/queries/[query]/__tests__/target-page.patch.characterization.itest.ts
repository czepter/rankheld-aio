import { eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  gscDailyQueryPage,
  keywordQueries,
  pages as projectPages,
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
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import { UNASSIGNED_KEYWORD_NORMALIZED_QUERY } from "~~/shared/utils/project-unassigned-keyword";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function insertPage(input: {
  projectId: number;
  cuid: string;
  url: string;
}) {
  const [row] = await db
    .insert(projectPages)
    .values({ projectId: input.projectId, cuid: input.cuid, url: input.url })
    .returning();
  return row!;
}

async function insertKeywordQuery(input: {
  projectId: number;
  cuid: string;
  query: string;
  targetPageId?: number | null;
  targetPageUrl?: string | null;
}) {
  const [row] = await db
    .insert(keywordQueries)
    .values({
      projectId: input.projectId,
      cuid: input.cuid,
      query: input.query,
      normalizedQuery: normalizeProjectKeywordQuery(input.query),
      firstSeenDate: "2026-06-01",
      lastSeenDate: "2026-07-01",
      targetPageId: input.targetPageId ?? null,
      targetPageUrl: input.targetPageUrl ?? null,
    })
    .returning();
  return row!;
}

async function insertQueryPage(input: {
  propertyId: number;
  pageId: number;
  query: string;
  pageUrl: string;
  date: string;
  clicks: number;
  impressions: number;
  position: number;
}) {
  await db.insert(gscDailyQueryPage).values({
    projectGscPropertyId: input.propertyId,
    pageId: input.pageId,
    query: input.query,
    pageUrl: input.pageUrl,
    date: input.date,
    clicks: input.clicks,
    impressions: input.impressions,
    ctr: input.impressions > 0 ? input.clicks / input.impressions : 0,
    position: input.position,
    fetchedAt: FIXED_NOW,
  });
}

async function loadPersistedKeywordQuery(cuid: string) {
  const [row] = await db
    .select()
    .from(keywordQueries)
    .where(eq(keywordQueries.cuid, cuid))
    .limit(1);
  return row ?? null;
}

describeIntegration(
  "PATCH /api/projects/[cuid]/queries/[query]/target-page characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/queries/[query]/target-page.patch").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/queries/[query]/target-page.patch")
      ).default;
    });

    it("persists the target page and reports 'ok' when it is also the best-ranking page", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "tpatch-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "tpatch-project",
          });
          const property = await makeGscProperty({
            projectId: project.id,
            userId: owner.id,
          });

          const pageA = await insertPage({
            projectId: project.id,
            cuid: "tpatch-page-a",
            url: "/shoes-a",
          });
          await insertPage({
            projectId: project.id,
            cuid: "tpatch-page-b",
            url: "/shoes-b",
          });
          await insertKeywordQuery({
            projectId: project.id,
            cuid: "tpatch-kq",
            query: "running shoes",
          });

          // In range: decides ranking/status.
          await insertQueryPage({
            propertyId: property.id,
            pageId: pageA.id,
            query: "running shoes",
            pageUrl: "/shoes-a",
            date: "2026-07-05",
            clicks: 50,
            impressions: 500,
            position: 3.0,
          });
          await insertQueryPage({
            propertyId: property.id,
            pageId: pageA.id, // pageId is irrelevant to the /shoes-b group key
            query: "running shoes",
            pageUrl: "/shoes-b",
            date: "2026-07-05",
            clicks: 80,
            impressions: 800,
            position: 5.0,
          });
          // Outside the requested date range — must not affect the ranking.
          await insertQueryPage({
            propertyId: property.id,
            pageId: pageA.id,
            query: "running shoes",
            pageUrl: "/shoes-b",
            date: "2026-06-01",
            clicks: 9999,
            impressions: 1,
            position: 1.0,
          });

          await mockSession(owner.id);
          const result = await callEndpoint<{
            keywordQuery: {
              id: string;
              targetPage: { id: string; url: string };
            };
            targetPage: { id: string; url: string };
            targetStatus: string;
            filters: { startDate: string; endDate: string; country: string };
          }>(handler, {
            method: "PATCH",
            params: { cuid: "tpatch-project", query: "tpatch-kq" },
            query: { startDate: "2026-07-01", endDate: "2026-07-10" },
            body: { targetPageCuid: "tpatch-page-a" },
          });

          expect(result).toMatchSnapshot();
          expect(result.targetStatus).toBe("ok");
          expect(result.targetPage).toEqual({
            id: "tpatch-page-a",
            url: "/shoes-a",
          });

          // Persisted-row assertion: the DB write, not just the response JSON.
          // targetPageUrl must be defaulted to null even though it was never
          // mentioned in the request body — setKeywordQueryTargetPageForUser
          // always nulls it out when targetPageId is set.
          const persisted = await loadPersistedKeywordQuery("tpatch-kq");
          expect(persisted).not.toBeNull();
          expect(persisted!.targetPageId).toBe(pageA.id);
          expect(persisted!.targetPageUrl).toBeNull();
          // updatedAt is set to `new Date()` in application code (faked to
          // FIXED_NOW here), not Postgres's own now() — unlike the fixture's
          // insert-time updatedAt (real DB clock), so it cannot be compared
          // as "later than" the fixture value without assuming a wall-clock
          // relationship between FIXED_NOW and whenever this suite runs.
          expect(persisted!.updatedAt.getTime()).toBe(FIXED_NOW.getTime());
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("reports 'mismatch' when the persisted target page is not the best-ranking page", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tpatch-mismatch-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tpatch-mismatch-project",
        });
        const property = await makeGscProperty({
          projectId: project.id,
          userId: owner.id,
        });

        const pageA = await insertPage({
          projectId: project.id,
          cuid: "tpatch-mismatch-page-a",
          url: "/shoes-a",
        });
        const pageB = await insertPage({
          projectId: project.id,
          cuid: "tpatch-mismatch-page-b",
          url: "/shoes-b",
        });
        await insertKeywordQuery({
          projectId: project.id,
          cuid: "tpatch-mismatch-kq",
          query: "running shoes",
        });

        await insertQueryPage({
          propertyId: property.id,
          pageId: pageA.id,
          query: "running shoes",
          pageUrl: "/shoes-a",
          date: "2026-07-05",
          clicks: 50,
          impressions: 500,
          position: 3.0, // Best-ranking page.
        });
        await insertQueryPage({
          propertyId: property.id,
          pageId: pageB.id,
          query: "running shoes",
          pageUrl: "/shoes-b",
          date: "2026-07-05",
          clicks: 80,
          impressions: 800,
          position: 5.0,
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{ targetStatus: string }>(handler, {
          method: "PATCH",
          params: {
            cuid: "tpatch-mismatch-project",
            query: "tpatch-mismatch-kq",
          },
          query: { startDate: "2026-07-01", endDate: "2026-07-10" },
          body: { targetPageCuid: "tpatch-mismatch-page-b" },
        });

        expect(result.targetStatus).toBe("mismatch");

        const persisted = await loadPersistedKeywordQuery("tpatch-mismatch-kq");
        expect(persisted!.targetPageId).toBe(pageB.id);
      });
    });

    it("resolves the keyword query by normalized text when no cuid matches the route param", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tpatch-text-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tpatch-text-project",
        });
        const pageA = await insertPage({
          projectId: project.id,
          cuid: "tpatch-text-page-a",
          url: "/shoes-a",
        });
        await insertKeywordQuery({
          projectId: project.id,
          cuid: "tpatch-text-kq",
          query: "Running Shoes",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{
          keywordQuery: { id: string };
        }>(handler, {
          method: "PATCH",
          // Route param is the raw (differently-cased) query text, not the
          // cuid — resolveProjectAndKeywordQueryForUser falls back to a
          // normalizedQuery match.
          params: { cuid: "tpatch-text-project", query: "running shoes" },
          query: { startDate: "2026-07-01", endDate: "2026-07-10" },
          body: { targetPageCuid: "tpatch-text-page-a" },
        });

        expect(result.keywordQuery.id).toBe("tpatch-text-kq");

        const persisted = await loadPersistedKeywordQuery("tpatch-text-kq");
        expect(persisted!.targetPageId).toBe(pageA.id);
      });
    });

    it("refuses a synthetic unassigned-keyword query with 400", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tpatch-unassigned-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tpatch-unassigned-project",
        });
        await insertPage({
          projectId: project.id,
          cuid: "tpatch-unassigned-page-a",
          url: "/shoes-a",
        });
        await db.insert(keywordQueries).values({
          projectId: project.id,
          cuid: "tpatch-unassigned-kq",
          query: "Nicht zugeordnet",
          normalizedQuery: UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "PATCH",
            params: {
              cuid: "tpatch-unassigned-project",
              query: "tpatch-unassigned-kq",
            },
            body: { targetPageCuid: "tpatch-unassigned-page-a" },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("refuses a project owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tpatch-404-owner" });
        const intruder = await makeUser({ id: "tpatch-404-intruder" });
        await makeProject({ userId: owner.id, cuid: "tpatch-404-project" });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "PATCH",
            params: { cuid: "tpatch-404-project", query: "anything" },
            body: { targetPageCuid: "does-not-matter" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
