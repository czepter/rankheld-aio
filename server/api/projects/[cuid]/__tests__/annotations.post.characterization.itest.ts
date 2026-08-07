import { eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  performanceAnnotationKeywords,
  performanceAnnotationPages,
  performanceAnnotations,
} from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

type CreateResponse = {
  annotation: {
    id: string;
    date: string;
    note: string;
    keywords: string[];
    pages: string[];
    createdAt: string;
  };
};

async function loadPersistedAnnotation(cuid: string) {
  const [row] = await db
    .select()
    .from(performanceAnnotations)
    .where(eq(performanceAnnotations.cuid, cuid))
    .limit(1);
  if (!row) return null;

  const keywordRows = await db
    .select({ keyword: performanceAnnotationKeywords.keyword })
    .from(performanceAnnotationKeywords)
    .where(eq(performanceAnnotationKeywords.annotationId, row.id));
  const pageRows = await db
    .select({ page: performanceAnnotationPages.page })
    .from(performanceAnnotationPages)
    .where(eq(performanceAnnotationPages.annotationId, row.id));

  return {
    row,
    keywords: keywordRows.map((r) => r.keyword).sort(),
    pages: pageRows.map((r) => r.page).sort(),
  };
}

describeIntegration(
  "POST /api/projects/[cuid]/annotations characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/annotations.post").default;

    beforeAll(async () => {
      handler = (await import("#server/api/projects/[cuid]/annotations.post"))
        .default;
    });

    it("persists an annotation with both keyword and page links populated, and defaults the untouched columns", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "annpost-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "annpost-project",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<CreateResponse>(handler, {
          method: "POST",
          params: { cuid: "annpost-project" },
          body: {
            date: "2026-07-05",
            note: "Both links populated",
            keywords: ["shoes"],
            pages: ["/shoes-page"],
          },
        });

        const normalized = {
          ...result.annotation,
          id: "<generated-cuid>",
          createdAt: "<created-date>",
        };
        expect(normalized).toMatchSnapshot();
        expect(result.annotation.date).toBe("2026-07-05");
        expect(result.annotation.note).toBe("Both links populated");
        expect(result.annotation.keywords).toEqual(["shoes"]);
        expect(result.annotation.pages).toEqual(["/shoes-page"]);

        // Persisted-row assertion: the response JSON alone cannot see which
        // columns the endpoint left at their schema default (kind/status/
        // priority/evidence/createdByClientId/idempotencyKey) — a refactor
        // could return identical JSON while silently starting to populate
        // (or stop defaulting) one of these.
        const persisted = await loadPersistedAnnotation(result.annotation.id);
        expect(persisted).not.toBeNull();
        expect(persisted!.row).toMatchObject({
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-05",
          note: "Both links populated",
          kind: "note",
          status: null,
          priority: null,
          evidence: null,
          createdByClientId: null,
          idempotencyKey: null,
        });
        expect(persisted!.keywords).toEqual(["shoes"]);
        expect(persisted!.pages).toEqual(["/shoes-page"]);
      });
    });

    it("normalizes keywords/pages before persisting: splits on comma/newline, trims, dedupes", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "annpost-norm-owner" });
        await makeProject({
          userId: owner.id,
          cuid: "annpost-norm-project",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<CreateResponse>(handler, {
          method: "POST",
          params: { cuid: "annpost-norm-project" },
          body: {
            date: "2026-07-06",
            note: "Normalization check",
            keywords: ["Keyword1, Keyword2\nKeyword1", "  Keyword3  "],
            pages: ["/a , /b", "/a"],
          },
        });

        expect(result.annotation.keywords.slice().sort()).toEqual([
          "Keyword1",
          "Keyword2",
          "Keyword3",
        ]);
        expect(result.annotation.pages.slice().sort()).toEqual(["/a", "/b"]);

        const persisted = await loadPersistedAnnotation(result.annotation.id);
        expect(persisted!.keywords).toEqual([
          "Keyword1",
          "Keyword2",
          "Keyword3",
        ]);
        expect(persisted!.pages).toEqual(["/a", "/b"]);
      });
    });

    it("persists an annotation with no keyword/page links (both defaulted to empty)", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "annpost-empty-owner" });
        await makeProject({
          userId: owner.id,
          cuid: "annpost-empty-project",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<CreateResponse>(handler, {
          method: "POST",
          params: { cuid: "annpost-empty-project" },
          body: { date: "2026-07-07", note: "No links" },
        });

        expect(result.annotation.keywords).toEqual([]);
        expect(result.annotation.pages).toEqual([]);

        const persisted = await loadPersistedAnnotation(result.annotation.id);
        expect(persisted!.keywords).toEqual([]);
        expect(persisted!.pages).toEqual([]);
      });
    });

    it("rejects a body missing the required note with 400", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "annpost-400-owner" });
        await makeProject({ userId: owner.id, cuid: "annpost-400-project" });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: "annpost-400-project" },
            body: { date: "2026-07-08", keywords: [], pages: [] },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("refuses a project owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "annpost-404-owner" });
        const intruder = await makeUser({ id: "annpost-404-intruder" });
        await makeProject({ userId: owner.id, cuid: "annpost-404-project" });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: "annpost-404-project" },
            body: {
              date: "2026-07-09",
              note: "Should 404",
              keywords: [],
              pages: [],
            },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
