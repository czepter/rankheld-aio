import { expect, it } from "vitest";

import * as annotationRepo from "#server/repositories/annotation.repo";
import {
  getProjectAnnotations,
  getProjectAnnotationTimeline,
} from "#server/services/annotations/reads";
import {
  createProjectAnnotation,
  updateProjectAnnotation,
} from "#server/services/annotations/writes";
import { ServiceError } from "#server/services/errors";
import {
  makeAnnotation,
  makeAnnotationKeywordLink,
  makeAnnotationPageLink,
  makeDailyQuery,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const NOW = new Date("2026-07-15T12:00:00.000Z");

describeIntegration("annotations service reads", () => {
  it("lists a project's annotations with their keyword/page links", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const annotation = await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-01",
        note: "launched a redesign",
      });
      await makeAnnotationKeywordLink({
        annotationId: annotation.id,
        keyword: "running shoes",
      });
      await makeAnnotationPageLink({
        annotationId: annotation.id,
        page: "/shoes",
      });

      const annotations = await getProjectAnnotations(user.id, project.cuid);

      expect(annotations).toEqual([
        {
          id: annotation.cuid,
          date: "2026-07-01",
          note: "launched a redesign",
          keywords: ["running shoes"],
          pages: ["/shoes"],
          kind: "note",
          createdAt: annotation.createdAt.toISOString(),
        },
      ]);
    });
  });

  it("filters by keyword and page as an intersection", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const matching = await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-01",
      });
      await makeAnnotationKeywordLink({
        annotationId: matching.id,
        keyword: "running shoes",
      });
      await makeAnnotationPageLink({
        annotationId: matching.id,
        page: "/shoes",
      });

      const keywordOnly = await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-02",
      });
      await makeAnnotationKeywordLink({
        annotationId: keywordOnly.id,
        keyword: "running shoes",
      });

      const annotations = await getProjectAnnotations(user.id, project.cuid, {
        keyword: "running shoes",
        page: "/shoes",
      });

      expect(annotations.map((a) => a.id)).toEqual([matching.cuid]);
    });
  });

  it("throws a 404 ServiceError for a project the caller does not own", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const stranger = await makeUser({ email: "stranger@example.com" });
      const project = await makeProject({ userId: owner.id });

      await expect(
        getProjectAnnotations(stranger.id, project.cuid),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("honors the injected `now` for the timeline evaluation window, not the wall clock", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });

      // annotationDate + 14 days = 2026-07-22, so with NOW = 2026-07-15 the
      // "after" window is still partial and gets clamped to `today`:
      // [2026-07-09, 2026-07-15]. That clamp is the whole point of this
      // fixture — the window has NOT yet reached its natural 14-day ceiling
      // as of the injected `now`, so which clock supplies "today" actually
      // changes the resulting window (unlike an annotation old enough that
      // both clocks agree the window already matured).
      const annotation = await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-08",
      });
      await makeAnnotationKeywordLink({
        annotationId: annotation.id,
        keyword: "running shoes",
      });

      // 2026-07-20 is deliberately OUTSIDE the injected "after" window
      // ([2026-07-09, 2026-07-15]) but INSIDE the window the real wall clock
      // would produce: the real "today" this suite runs on is long past
      // 2026-07-22 (today is 2026-07-27+), so a service that falls back to
      // `new Date()` clamps to the full, matured [2026-07-09, 2026-07-22]
      // window instead — which DOES include this row. If the service ever
      // stops honoring its `now` parameter, these clicks leak into the
      // "after" aggregate, `clicksDeltaPercent` flips from `null` to `100`,
      // and the assertion below fails. Do not move this date earlier — it
      // must stay strictly after the injected clamp and at/before the
      // natural 14-day ceiling to keep discriminating.
      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-20",
        query: "running shoes",
        clicks: 42,
      });

      const timeline = await getProjectAnnotationTimeline(
        user.id,
        project.cuid,
        {},
        NOW,
      );

      expect(timeline.annotations).toHaveLength(1);
      const [keywordDetail] = timeline.annotations[0]!.keywordDetails;
      expect(keywordDetail).toMatchObject({ value: "running shoes" });
      // beforeClicks is 0 and the row outside the correctly-clamped window
      // must not count, so afterClicks stays 0 too: calculateClicksDeltaPercent
      // returns null (not 100) precisely because the clamp excluded the row.
      expect(keywordDetail!.clicksDeltaPercent).toBeNull();
    });
  });
});

describeIntegration("annotations service writes", () => {
  it("creates an annotation with its keyword/page links inside one transaction", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      const created = await createProjectAnnotation(user.id, project.cuid, {
        date: "2026-07-01",
        note: "launched a redesign",
        keywords: ["running shoes", "running shoes"],
        pages: ["/shoes"],
      });

      expect(created.keywords).toEqual(["running shoes"]);
      expect(created.pages).toEqual(["/shoes"]);

      const persisted = await getProjectAnnotations(user.id, project.cuid);
      expect(persisted).toEqual([created]);
    });
  });

  it("updates an annotation, replacing its links wholesale", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const annotation = await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-01",
        note: "before",
      });
      await makeAnnotationKeywordLink({
        annotationId: annotation.id,
        keyword: "old keyword",
      });

      const updated = await updateProjectAnnotation(
        user.id,
        project.cuid,
        annotation.cuid,
        {
          date: "2026-07-02",
          note: "after",
          keywords: ["new keyword"],
          pages: [],
        },
      );

      expect(updated.note).toBe("after");
      expect(updated.keywords).toEqual(["new keyword"]);

      const persisted = await getProjectAnnotations(user.id, project.cuid);
      expect(persisted).toEqual([updated]);
    });
  });

  it("rolls back the annotation row when a link insert fails mid-transaction", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      // Call the repository directly (not the service) so the DB-level
      // failure is the thing under test, not JS-level input validation:
      // `createProjectAnnotation` normalizes `keywords` through
      // `normalizeAnnotationLinks`, which would throw on a `null` entry
      // (`item.split` on `null`) before ever reaching the DB, making that
      // path unable to discriminate the transaction wrapper at all.
      //
      // `keyword` is NOT NULL at the DB level (schema.postgres.ts's
      // `performanceAnnotationKeywords`), and `insertKeywordLinksIgnoringDuplicates`
      // only ignores UNIQUE-constraint conflicts via `onConflictDoNothing` —
      // a NOT NULL violation still throws. `createWithLinks` opens its own
      // `db.transaction` (server/repositories/annotation.repo.ts), so this
      // forces a genuine mid-transaction failure on the second of three
      // statements. If that transaction wrapper were ever dropped in favor
      // of three loose statements, the annotation insert from the first
      // statement would already be committed and this assertion would fail.
      await expect(
        annotationRepo.createWithLinks(
          {
            projectId: project.id,
            userId: user.id,
            date: "2026-07-01",
            note: "should not persist",
            updatedAt: new Date(),
          },
          [null as unknown as string],
          [],
        ),
      ).rejects.toThrow();

      const persisted = await getProjectAnnotations(user.id, project.cuid);
      expect(persisted).toEqual([]);
    });
  });

  it("throws a 404 ServiceError updating an annotation cuid that does not exist", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      await expect(
        updateProjectAnnotation(user.id, project.cuid, "missing-cuid", {
          date: "2026-07-02",
          note: "after",
          keywords: [],
          pages: [],
        }),
      ).rejects.toEqual(new ServiceError(404, "Annotation not found"));
    });
  });
});
