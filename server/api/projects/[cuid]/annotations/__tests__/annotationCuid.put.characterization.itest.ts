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

type UpdateResponse = {
  annotation: {
    id: string;
    date: string;
    note: string;
    keywords: string[];
    pages: string[];
    createdAt: string;
  };
};

// A comfortably-past, DB-independent instant for `insertAnnotation`'s
// optional `updatedAt` override — see its docstring for why the ordering
// assertion needs it.
const WELL_IN_THE_PAST = new Date("2000-01-01T00:00:00.000Z");

async function insertAnnotation(input: {
  cuid: string;
  projectId: number;
  userId: string;
  date: string;
  note: string;
  keywords?: string[];
  pages?: string[];
  updatedAt?: Date;
}) {
  const [row] = await db
    .insert(performanceAnnotations)
    .values({
      cuid: input.cuid,
      projectId: input.projectId,
      userId: input.userId,
      date: input.date,
      note: input.note,
      ...(input.updatedAt ? { updatedAt: input.updatedAt } : {}),
    })
    .returning();
  const annotation = row!;

  if (input.keywords?.length) {
    await db
      .insert(performanceAnnotationKeywords)
      .values(
        input.keywords.map((keyword) => ({
          annotationId: annotation.id,
          keyword,
        })),
      );
  }
  if (input.pages?.length) {
    await db
      .insert(performanceAnnotationPages)
      .values(
        input.pages.map((page) => ({ annotationId: annotation.id, page })),
      );
  }

  return annotation;
}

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
  "PUT /api/projects/[cuid]/annotations/[annotationCuid] characterization",
  () => {
    let handler: typeof import(
      "#server/api/projects/[cuid]/annotations/[annotationCuid].put"
    ).default;

    beforeAll(async () => {
      handler = (
        await import(
          "#server/api/projects/[cuid]/annotations/[annotationCuid].put"
        )
      ).default;
    });

    it("replaces both link tables in full, and leaves untouched columns alone", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "annput-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "annput-project",
        });
        // `updatedAt` is pinned well in the past rather than left to the
        // column's `defaultNow()`: this row is inserted straight through
        // Postgres's own clock, while the PUT below sets its new `updatedAt`
        // from the Node process's clock (server/services/annotations/writes.ts
        // -> `new Date()`). Those two clocks are not guaranteed to agree to
        // sub-millisecond precision, so comparing "the moment this insert's
        // default ran" against "the moment that new Date() ran" is flaky by
        // construction — confirmed flaky on unmodified f6be142 (verified by
        // stash). Pinning the baseline to an unambiguous past instant keeps
        // the assertion below meaningful (updatedAt must still strictly
        // advance) without depending on two different clocks' agreement.
        const original = await insertAnnotation({
          cuid: "annput-annotation",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-01",
          note: "Original note",
          keywords: ["old-keyword"],
          pages: ["/old-page"],
          updatedAt: WELL_IN_THE_PAST,
        });

        await mockSession(owner.id);
        const result = await callEndpoint<UpdateResponse>(handler, {
          method: "PUT",
          params: { cuid: "annput-project", annotationCuid: "annput-annotation" },
          body: {
            date: "2026-07-15",
            note: "Updated note",
            keywords: ["new-keyword"],
            pages: ["/new-page"],
          },
        });

        const normalized = {
          ...result.annotation,
          createdAt: "<created-date>",
        };
        expect(normalized).toMatchSnapshot();
        expect(result.annotation.id).toBe("annput-annotation");
        expect(result.annotation.date).toBe("2026-07-15");
        expect(result.annotation.note).toBe("Updated note");
        expect(result.annotation.keywords).toEqual(["new-keyword"]);
        expect(result.annotation.pages).toEqual(["/new-page"]);

        // Persisted-row assertion: the old links must be gone, not merely
        // shadowed, and columns the PUT body never mentions (kind/status/
        // priority/evidence/createdByClientId/idempotencyKey, plus the row's
        // primary key and cuid) must be untouched by the replace.
        const persisted = await loadPersistedAnnotation("annput-annotation");
        expect(persisted).not.toBeNull();
        expect(persisted!.row).toMatchObject({
          id: original.id,
          cuid: "annput-annotation",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-15",
          note: "Updated note",
          kind: "note",
          status: null,
          priority: null,
          evidence: null,
          createdByClientId: null,
          idempotencyKey: null,
        });
        expect(persisted!.keywords).toEqual(["new-keyword"]);
        expect(persisted!.pages).toEqual(["/new-page"]);
        expect(
          persisted!.row.updatedAt.getTime(),
        ).toBeGreaterThan(original.updatedAt.getTime());
        expect(persisted!.row.createdAt.getTime()).toBe(
          original.createdAt.getTime(),
        );
      });
    });

    it("clears both link tables when the body sends empty arrays", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "annput-clear-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "annput-clear-project",
        });
        await insertAnnotation({
          cuid: "annput-clear-annotation",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-01",
          note: "Has links",
          keywords: ["keyword-a"],
          pages: ["/page-a"],
        });

        await mockSession(owner.id);
        const result = await callEndpoint<UpdateResponse>(handler, {
          method: "PUT",
          params: {
            cuid: "annput-clear-project",
            annotationCuid: "annput-clear-annotation",
          },
          body: {
            date: "2026-07-01",
            note: "Links cleared",
            keywords: [],
            pages: [],
          },
        });

        expect(result.annotation.keywords).toEqual([]);
        expect(result.annotation.pages).toEqual([]);

        const persisted = await loadPersistedAnnotation(
          "annput-clear-annotation",
        );
        expect(persisted!.keywords).toEqual([]);
        expect(persisted!.pages).toEqual([]);
      });
    });

    it("refuses an annotation that does not belong to the given project with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "annput-wrongproj-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "annput-wrongproj-project",
        });
        await makeProject({
          userId: owner.id,
          cuid: "annput-wrongproj-other",
        });
        await insertAnnotation({
          cuid: "annput-wrongproj-annotation",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-01",
          note: "Belongs to the first project",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "PUT",
            params: {
              cuid: "annput-wrongproj-other",
              annotationCuid: "annput-wrongproj-annotation",
            },
            body: {
              date: "2026-07-02",
              note: "Should 404",
              keywords: [],
              pages: [],
            },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("refuses an annotation owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "annput-404-owner" });
        const intruder = await makeUser({ id: "annput-404-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "annput-404-project",
        });
        await insertAnnotation({
          cuid: "annput-404-annotation",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-01",
          note: "Owner's annotation",
        });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "PUT",
            params: {
              cuid: "annput-404-project",
              annotationCuid: "annput-404-annotation",
            },
            body: {
              date: "2026-07-02",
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
