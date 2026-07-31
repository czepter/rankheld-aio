import { eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { keywordQueries, pages as projectPages } from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { FIXED_NOW, makeProject, makeUser } from "#server/test/factories";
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

async function loadPersistedKeywordQuery(cuid: string) {
  const [row] = await db
    .select()
    .from(keywordQueries)
    .where(eq(keywordQueries.cuid, cuid))
    .limit(1);
  return row ?? null;
}

describeIntegration(
  "DELETE /api/projects/[cuid]/queries/[query]/target-page characterization",
  () => {
    let handler: typeof import(
      "#server/api/projects/[cuid]/queries/[query]/target-page.delete"
    ).default;

    beforeAll(async () => {
      handler = (
        await import(
          "#server/api/projects/[cuid]/queries/[query]/target-page.delete"
        )
      ).default;
    });

    it("clears a previously-set target page and matches the committed response contract", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "tdel-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "tdel-project",
          });
          const page = await insertPage({
            projectId: project.id,
            cuid: "tdel-page",
            url: "/shoes-a",
          });
          await insertKeywordQuery({
            projectId: project.id,
            cuid: "tdel-kq",
            query: "running shoes",
            targetPageId: page.id,
            targetPageUrl: null,
          });

          await mockSession(owner.id);
          const result = await callEndpoint<{
            keywordQuery: {
              id: string;
              firstSeenDate: string;
              lastSeenDate: string;
              targetPage: null;
            };
            targetPage: null;
            targetStatus: string;
          }>(handler, {
            method: "DELETE",
            params: { cuid: "tdel-project", query: "tdel-kq" },
          });

          expect(result).toMatchSnapshot();
          expect(result.targetStatus).toBe("unset");
          expect(result.targetPage).toBeNull();
          expect(result.keywordQuery.targetPage).toBeNull();

          // Persisted-row assertion: the fixture started with targetPageId
          // set to a real page — this proves the DELETE actually clears the
          // existing FK rather than the response merely reporting `unset`
          // because it never looked.
          const persisted = await loadPersistedKeywordQuery("tdel-kq");
          expect(persisted).not.toBeNull();
          expect(persisted!.targetPageId).toBeNull();
          expect(persisted!.targetPageUrl).toBeNull();
          expect(persisted!.updatedAt.getTime()).toBe(FIXED_NOW.getTime());
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("is a no-op-shaped response when the target page was already unset", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tdel-noop-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tdel-noop-project",
        });
        await insertKeywordQuery({
          projectId: project.id,
          cuid: "tdel-noop-kq",
          query: "running shoes",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{ targetStatus: string }>(handler, {
          method: "DELETE",
          params: { cuid: "tdel-noop-project", query: "tdel-noop-kq" },
        });

        expect(result.targetStatus).toBe("unset");

        const persisted = await loadPersistedKeywordQuery("tdel-noop-kq");
        expect(persisted!.targetPageId).toBeNull();
      });
    });

    it("refuses a synthetic unassigned-keyword query with 400", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tdel-unassigned-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "tdel-unassigned-project",
        });
        await db.insert(keywordQueries).values({
          projectId: project.id,
          cuid: "tdel-unassigned-kq",
          query: "Nicht zugeordnet",
          normalizedQuery: UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "DELETE",
            params: {
              cuid: "tdel-unassigned-project",
              query: "tdel-unassigned-kq",
            },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("refuses an unknown keyword query with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tdel-unknown-owner" });
        await makeProject({ userId: owner.id, cuid: "tdel-unknown-project" });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "DELETE",
            params: { cuid: "tdel-unknown-project", query: "does-not-exist" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("refuses a project owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "tdel-404-owner" });
        const intruder = await makeUser({ id: "tdel-404-intruder" });
        await makeProject({ userId: owner.id, cuid: "tdel-404-project" });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "DELETE",
            params: { cuid: "tdel-404-project", query: "anything" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
