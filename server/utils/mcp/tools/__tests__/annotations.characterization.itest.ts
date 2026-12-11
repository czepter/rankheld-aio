import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  keywordQueries,
  pages as projectPages,
  performanceAnnotationKeywords,
  performanceAnnotationPages,
  performanceAnnotations,
  syncEvents,
} from "#server/db/schema.postgres";
import type { McpRequestAuth } from "#server/utils/mcp/auth";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import { FIXED_NOW, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";

const authFor = (
  userId: string,
  clientId = "characterization-client",
): McpRequestAuth => ({
  userId,
  clientId,
  scopes: [],
  resource: "https://example.com/mcp",
  tokenId: "characterization-token",
});

async function insertAnnotation(input: {
  cuid: string;
  projectId: number;
  userId: string;
  date: string;
  note: string;
  kind?: string;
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
      kind: input.kind ?? "note",
      updatedAt: input.updatedAt,
    })
    .returning();
  const annotation = row!;

  if (input.keywords?.length) {
    await db.insert(performanceAnnotationKeywords).values(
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
  "MCP annotation + target-page tools characterization",
  () => {
    it("rankheld_list_sync_events: orders desc by id, paginates to exhaustion, refuses an unowned project", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "mcp-sync-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "mcp-sync-project",
        });

        for (let index = 0; index < 4; index += 1) {
          await db.insert(syncEvents).values({
            projectId: project.id,
            type: "gsc_sync",
            title: `Sync event ${index}`,
            detail: null,
            metadata: null,
          });
        }

        const handlers = createRankheldMcpToolHandlers();
        const auth = authFor(owner.id);

        const firstPage = await handlers.rankheld_list_sync_events({
          input: { project_cuid: "mcp-sync-project", limit: 2 },
          auth,
        });
        expect(firstPage.nextCursor).not.toBeNull();
        expect(
          (firstPage.events as Array<{ title: string }>).map((e) => e.title),
        ).toEqual(["Sync event 3", "Sync event 2"]);

        // FIXED (sub-project 3, Task 5): the repository's cursor branch used
        // `gt(syncEvents.id, cursorId)` combined with `orderBy(desc(id))`. For
        // descending order, "older than the last row on this page" is `lt`,
        // not `gt` — `gt` walked back toward the newest rows instead of
        // forward toward older ones, so with 4 seeded events (ids 1-4) and
        // limit 2, page two repeated page one's rows and ids 1-2 were never
        // reachable. Now page two returns the next-older pair.
        const secondPage = await handlers.rankheld_list_sync_events({
          input: {
            project_cuid: "mcp-sync-project",
            limit: 2,
            cursor: firstPage.nextCursor as string,
          },
          auth,
        });
        expect(
          (secondPage.events as Array<{ title: string }>).map((e) => e.title),
        ).toEqual(["Sync event 1", "Sync event 0"]);
        expect(secondPage.nextCursor).toBeNull();

        // Non-overlap alone is satisfied by a lossy implementation too (that
        // is exactly how the `gt`/`lt` off-by-one survived). Walk the cursor
        // to exhaustion and assert completeness: the union of every page must
        // equal the full seeded set, with nothing skipped or repeated at a
        // page boundary.
        const seenTitles: string[] = [];
        let cursor: string | undefined;
        do {
          const page = await handlers.rankheld_list_sync_events({
            input: { project_cuid: "mcp-sync-project", limit: 2, cursor },
            auth,
          });
          seenTitles.push(
            ...(page.events as Array<{ title: string }>).map((e) => e.title),
          );
          cursor = page.nextCursor ?? undefined;
        } while (cursor);

        const expectedTitles = Array.from(
          { length: 4 },
          (_, index) => `Sync event ${index}`,
        );
        expect(new Set(seenTitles)).toEqual(new Set(expectedTitles));
        expect(seenTitles).toHaveLength(expectedTitles.length);

        const intruder = await makeUser({ id: "mcp-sync-intruder" });
        await expect(
          handlers.rankheld_list_sync_events({
            input: { project_cuid: "mcp-sync-project" },
            auth: authFor(intruder.id),
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("rankheld_get_annotation_timeline + rankheld_get_measure_board: filters by kind and serializes links", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "mcp-timeline-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "mcp-timeline-project",
        });

        await insertAnnotation({
          cuid: "mcp-timeline-note-1",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-10",
          note: "Note one",
          kind: "note",
          keywords: ["shoes"],
          pages: ["/shoes"],
        });
        await insertAnnotation({
          cuid: "mcp-timeline-note-2",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-05",
          note: "Note two",
          kind: "note",
        });
        await insertAnnotation({
          cuid: "mcp-timeline-measure",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-01",
          note: "A measure",
          kind: "measure",
        });

        const handlers = createRankheldMcpToolHandlers();
        const auth = authFor(owner.id);

        const fullTimeline = await handlers.rankheld_get_annotation_timeline({
          input: { project_cuid: "mcp-timeline-project", limit: 10 },
          auth,
        });
        expect(
          (fullTimeline.annotations as Array<{ cuid: string }>).map(
            (a) => a.cuid,
          ),
        ).toEqual([
          "mcp-timeline-note-1",
          "mcp-timeline-note-2",
          "mcp-timeline-measure",
        ]);
        const noteOne = (
          fullTimeline.annotations as Array<{
            cuid: string;
            keywords: string[];
            pages: string[];
          }>
        ).find((a) => a.cuid === "mcp-timeline-note-1")!;
        expect(noteOne.keywords).toEqual(["shoes"]);
        expect(noteOne.pages).toEqual(["/shoes"]);

        const measureOnly = await handlers.rankheld_get_annotation_timeline({
          input: { project_cuid: "mcp-timeline-project", kind: "measure" },
          auth,
        });
        expect(
          (measureOnly.annotations as Array<{ cuid: string }>).map(
            (a) => a.cuid,
          ),
        ).toEqual(["mcp-timeline-measure"]);

        const measureBoard = await handlers.rankheld_get_measure_board({
          input: { project_cuid: "mcp-timeline-project" },
          auth,
        });
        expect(
          (measureBoard.measures as Array<{ cuid: string }>).map((m) => m.cuid),
        ).toEqual(["mcp-timeline-measure"]);
      });
    });

    it("rankheld_get_annotation_timeline: paginates a (date, id) cursor to exhaustion without skips or repeats", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "mcp-timeline-page-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "mcp-timeline-page-project",
        });

        // Dates deliberately do NOT co-order with insertion id — this is the
        // case that breaks a cursor carrying only `id` while the sort key is
        // `(date desc, id desc)`. Sorted by (date desc, id desc), the expected
        // walk order is: A (07-10, id 1), C (07-05, id 3), B (07-01, id 2).
        const a = await insertAnnotation({
          cuid: "mcp-timeline-page-a",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-10",
          note: "A",
        });
        const b = await insertAnnotation({
          cuid: "mcp-timeline-page-b",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-01",
          note: "B",
        });
        const c = await insertAnnotation({
          cuid: "mcp-timeline-page-c",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-05",
          note: "C",
        });
        expect([a.id, b.id, c.id]).toEqual([a.id, a.id + 1, a.id + 2]);

        const handlers = createRankheldMcpToolHandlers();
        const auth = authFor(owner.id);

        const firstPage = await handlers.rankheld_get_annotation_timeline({
          input: { project_cuid: "mcp-timeline-page-project", limit: 2 },
          auth,
        });
        expect(
          (firstPage.annotations as Array<{ cuid: string }>).map((r) => r.cuid),
        ).toEqual(["mcp-timeline-page-a", "mcp-timeline-page-c"]);
        expect(firstPage.nextCursor).not.toBeNull();

        const secondPage = await handlers.rankheld_get_annotation_timeline({
          input: {
            project_cuid: "mcp-timeline-page-project",
            limit: 2,
            cursor: firstPage.nextCursor as string,
          },
          auth,
        });
        expect(
          (secondPage.annotations as Array<{ cuid: string }>).map(
            (r) => r.cuid,
          ),
        ).toEqual(["mcp-timeline-page-b"]);
        expect(secondPage.nextCursor).toBeNull();

        // Non-overlap alone would pass a lossy implementation; overlap alone
        // would pass a repeating one. Walk to exhaustion and assert the union
        // of pages is exactly the seeded set, with the right count.
        const seenCuids: string[] = [];
        let cursor: string | undefined;
        do {
          const page = await handlers.rankheld_get_annotation_timeline({
            input: {
              project_cuid: "mcp-timeline-page-project",
              limit: 2,
              cursor,
            },
            auth,
          });
          seenCuids.push(
            ...(page.annotations as Array<{ cuid: string }>).map((r) => r.cuid),
          );
          cursor = page.nextCursor ?? undefined;
        } while (cursor);

        const expectedCuids = [
          "mcp-timeline-page-a",
          "mcp-timeline-page-b",
          "mcp-timeline-page-c",
        ];
        expect(new Set(seenCuids)).toEqual(new Set(expectedCuids));
        expect(seenCuids).toHaveLength(expectedCuids.length);
      });
    });

    it("rankheld_create_annotation: persists both link tables, defaults, idempotency key gating and dedup", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "mcp-create-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "mcp-create-project",
        });

        const handlers = createRankheldMcpToolHandlers();
        const auth = authFor(owner.id, "mcp-create-client");

        const created = await handlers.rankheld_create_annotation({
          input: {
            project_cuid: "mcp-create-project",
            date: "2026-07-05",
            note: "Both links populated",
            keywords: ["shoes"],
            pages: ["/shoes-page"],
          },
          auth,
        });
        expect(created.idempotent).toBe(false);
        const createdAnnotation = created.annotation as { cuid: string };

        // Persisted-row assertion: unlike the REST create endpoint, the MCP
        // tool's repository DOES stamp createdByClientId from auth — this
        // pins that divergence so a later refactor onto the shared service
        // doesn't silently unify (or further diverge) the two behaviors.
        const persisted = await loadPersistedAnnotation(createdAnnotation.cuid);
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
          createdByClientId: "mcp-create-client",
          idempotencyKey: null,
        });
        expect(persisted!.keywords).toEqual(["shoes"]);
        expect(persisted!.pages).toEqual(["/shoes-page"]);

        // A measure requires an idempotency key.
        await expect(
          handlers.rankheld_create_annotation({
            input: {
              project_cuid: "mcp-create-project",
              date: "2026-07-06",
              note: "Missing idempotency key",
              kind: "measure",
            },
            auth,
          }),
        ).rejects.toMatchObject({ statusCode: 400 });

        const measure = await handlers.rankheld_create_annotation({
          input: {
            project_cuid: "mcp-create-project",
            date: "2026-07-06",
            note: "A measure",
            kind: "measure",
            status: "planned",
            priority: "high",
            idempotency_key: "measure-key-1",
          },
          auth,
        });
        expect(measure.idempotent).toBe(false);
        const measureAnnotation = measure.annotation as {
          cuid: string;
          status: string;
          priority: string;
        };
        const persistedMeasure = await loadPersistedAnnotation(
          measureAnnotation.cuid,
        );
        expect(persistedMeasure!.row).toMatchObject({
          kind: "measure",
          status: "planned",
          priority: "high",
          idempotencyKey: "measure-key-1",
        });

        // Repeating the same idempotency key must not create a second row.
        const repeat = await handlers.rankheld_create_annotation({
          input: {
            project_cuid: "mcp-create-project",
            date: "2026-07-07",
            note: "Different note, same key",
            kind: "measure",
            idempotency_key: "measure-key-1",
          },
          auth,
        });
        expect(repeat.idempotent).toBe(true);
        expect((repeat.annotation as { cuid: string }).cuid).toBe(
          measureAnnotation.cuid,
        );

        const rowsWithKey = await db
          .select()
          .from(performanceAnnotations)
          .where(eq(performanceAnnotations.idempotencyKey, "measure-key-1"));
        expect(rowsWithKey).toHaveLength(1);
      });
    });

    it("rankheld_update_annotation: patches only the given fields, always re-stamps createdByClientId, replaces links only when provided", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "mcp-update-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "mcp-update-project",
        });
        const original = await insertAnnotation({
          cuid: "mcp-update-annotation",
          projectId: project.id,
          userId: owner.id,
          date: "2026-07-01",
          note: "Original note",
          keywords: ["old-keyword"],
          pages: ["/old-page"],
        });

        const handlers = createRankheldMcpToolHandlers();
        const auth = authFor(owner.id, "mcp-update-client");

        // Patch only `note` — keywords/pages are omitted (`undefined`), so the
        // repository's `input.keywords !== undefined` guard must leave the
        // existing links alone.
        const noteOnlyUpdate = await handlers.rankheld_update_annotation({
          input: {
            annotation_cuid: "mcp-update-annotation",
            project_cuid: "mcp-update-project",
            note: "Patched note only",
          },
          auth,
        });
        expect(noteOnlyUpdate.updated).toBe(true);

        const afterNoteOnly = await loadPersistedAnnotation(
          "mcp-update-annotation",
        );
        expect(afterNoteOnly!.row.note).toBe("Patched note only");
        expect(afterNoteOnly!.keywords).toEqual(["old-keyword"]);
        expect(afterNoteOnly!.pages).toEqual(["/old-page"]);
        // createdByClientId is unconditionally re-stamped from auth.clientId on
        // every update — even one that never mentions client attribution.
        expect(afterNoteOnly!.row.createdByClientId).toBe("mcp-update-client");
        expect(original.createdByClientId).toBeNull();

        // Now replace both link tables explicitly.
        const linksUpdate = await handlers.rankheld_update_annotation({
          input: {
            annotation_cuid: "mcp-update-annotation",
            project_cuid: "mcp-update-project",
            keywords: ["new-keyword"],
            pages: [],
          },
          auth,
        });
        expect(linksUpdate.updated).toBe(true);

        const afterLinks = await loadPersistedAnnotation(
          "mcp-update-annotation",
        );
        expect(afterLinks!.keywords).toEqual(["new-keyword"]);
        expect(afterLinks!.pages).toEqual([]);

        expect({
          ...(linksUpdate.annotation as Record<string, unknown>),
          createdAt: "<created-date>",
          updatedAt: "<updated-date>",
        }).toMatchSnapshot();

        await expect(
          handlers.rankheld_update_annotation({
            input: {
              annotation_cuid: "does-not-exist",
              project_cuid: "mcp-update-project",
              note: "x",
            },
            auth,
          }),
        ).rejects.toMatchObject({ statusCode: 404 });

        await expect(
          handlers.rankheld_update_annotation({
            input: {
              annotation_cuid: "mcp-update-annotation",
              project_cuid: "mcp-update-project",
            },
            auth,
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("rankheld_set_keyword_target_page: persists the target page and validates required fields", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "mcp-target-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "mcp-target-project",
          });
          const page = await insertPage({
            projectId: project.id,
            cuid: "mcp-target-page",
            url: "/shoes-a",
          });
          await insertKeywordQuery({
            projectId: project.id,
            cuid: "mcp-target-kq",
            query: "running shoes",
          });

          const handlers = createRankheldMcpToolHandlers();
          const auth = authFor(owner.id);

          const result = await handlers.rankheld_set_keyword_target_page({
            input: {
              project_cuid: "mcp-target-project",
              keyword_query_cuid: "mcp-target-kq",
              target_page_cuid: "mcp-target-page",
            },
            auth,
          });

          expect(result).toMatchSnapshot();

          const persisted = await loadPersistedKeywordQuery("mcp-target-kq");
          expect(persisted!.targetPageId).toBe(page.id);
          expect(persisted!.targetPageUrl).toBeNull();
          expect(persisted!.updatedAt.getTime()).toBe(FIXED_NOW.getTime());

          await expect(
            handlers.rankheld_set_keyword_target_page({
              input: {
                project_cuid: "mcp-target-project",
                target_page_cuid: "mcp-target-page",
              },
              auth,
            }),
          ).rejects.toMatchObject({ statusCode: 400 });

          await expect(
            handlers.rankheld_set_keyword_target_page({
              input: {
                project_cuid: "mcp-target-project",
                keyword_query_cuid: "mcp-target-kq",
              },
              auth,
            }),
          ).rejects.toMatchObject({ statusCode: 400 });
        });
      } finally {
        vi.useRealTimers();
      }
    });
  },
);
