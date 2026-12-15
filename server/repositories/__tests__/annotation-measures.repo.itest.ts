import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import {
  performanceAnnotationKeywords,
  performanceAnnotationPages,
  performanceAnnotations,
} from "#server/db/schema.postgres";
import * as repo from "#server/repositories/annotation.repo";
import {
  makeAnnotation,
  makeAnnotationKeywordLink,
  makeAnnotationPageLink,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

async function seed() {
  const user = await makeUser();
  const project = await makeProject({ userId: user.id });
  return { user, project };
}

const measureValues = (
  seeded: Awaited<ReturnType<typeof seed>>,
  overrides: Partial<repo.NewAnnotationRow> = {},
): repo.NewAnnotationRow => ({
  projectId: seeded.project.id,
  userId: seeded.user.id,
  date: "2026-12-10",
  note: "Titel\nText",
  kind: "measure",
  status: "planned",
  ...overrides,
});

const linksOf = async (annotationId: number) => ({
  keywords: (
    await db
      .select({ keyword: performanceAnnotationKeywords.keyword })
      .from(performanceAnnotationKeywords)
      .where(eq(performanceAnnotationKeywords.annotationId, annotationId))
  )
    .map((row) => row.keyword)
    .sort(),
  pages: (
    await db
      .select({ page: performanceAnnotationPages.page })
      .from(performanceAnnotationPages)
      .where(eq(performanceAnnotationPages.annotationId, annotationId))
  )
    .map((row) => row.page)
    .sort(),
});

describeIntegration("annotation.repo: open measures are not notes", () => {
  it("leaves them out of the list, the timeline page and its total, and keeps done ones", () =>
    withCleanDb(async () => {
      const { user, project } = await seed();
      const make = (cuid: string, kind: string, status: string | null) =>
        makeAnnotation({
          projectId: project.id,
          userId: user.id,
          cuid,
          date: "2026-12-10",
          kind,
          status,
        });
      await make("note", "note", null);
      await make("incident-open", "incident", "planned");
      await make("done", "measure", "done");
      await make("no-status", "measure", null);
      await make("planned", "measure", "planned");
      await make("in-progress", "measure", "in_progress");
      await make("suggested", "measure", "suggested");
      await make("dismissed", "measure", "dismissed");
      await make("unknown", "measure", "whatever");

      const shown = ["done", "incident-open", "note"];
      expect(
        (await repo.listByProject(project.id)).map((row) => row.cuid).sort(),
      ).toEqual(shown);
      expect(
        (await repo.listByProjectOrderedByDateDesc(project.id, 100))
          .map((row) => row.cuid)
          .sort(),
      ).toEqual(shown);
      expect(await repo.countByProject(project.id)).toBe(3);
    }));

  it("still gives the MCP board every measure", () =>
    withCleanDb(async () => {
      const { user, project } = await seed();
      await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-12-10",
        kind: "measure",
        status: "planned",
      });

      expect(
        await repo.listMeasuresByProjectAndUser(project.id, user.id, 10),
      ).toHaveLength(1);
      expect(
        await repo.listByProjectAndUserPaged(project.id, user.id, {
          kind: "measure",
          limit: 10,
        }),
      ).toHaveLength(1);
    }));
});

describeIntegration("annotation.repo: measure reads", () => {
  it("lists the user's measures of the project, newest created first", () =>
    withCleanDb(async () => {
      const { user, project } = await seed();
      const other = await makeUser();
      const otherProject = await makeProject({ userId: user.id });
      const at = (day: string) => new Date(`${day}T10:00:00.000Z`);
      const make = (
        cuid: string,
        extra: Partial<Parameters<typeof makeAnnotation>[0]> = {},
      ) =>
        makeAnnotation({
          projectId: project.id,
          userId: user.id,
          cuid,
          date: "2026-12-01",
          kind: "measure",
          ...extra,
        });
      await make("old", { createdAt: at("2026-12-01") });
      await make("new", { createdAt: at("2026-12-09") });
      await make("note", { kind: "note" });
      await make("foreign-user", { userId: other.id });
      await make("foreign-project", { projectId: otherProject.id });

      const rows = await repo.listMeasuresNewestFirst(project.id, user.id, 10);
      expect(rows.map((row) => row.cuid)).toEqual(["new", "old"]);
      expect(
        await repo.listMeasuresNewestFirst(project.id, user.id, 1),
      ).toHaveLength(1);
    }));

  it("counts the active ones: no status, an unknown status, suggested, planned, in progress", () =>
    withCleanDb(async () => {
      const { user, project } = await seed();
      let i = 0;
      for (const status of [
        null,
        "whatever",
        "suggested",
        "planned",
        "in_progress",
        "done",
        "dismissed",
      ]) {
        i += 1;
        await makeAnnotation({
          projectId: project.id,
          userId: user.id,
          cuid: `m-${i}`,
          date: "2026-12-01",
          kind: "measure",
          status,
        });
      }
      await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-12-01",
        kind: "note",
        status: "planned",
      });

      expect(
        await repo.countActiveMeasures(project.id, user.id, [
          "done",
          "dismissed",
        ]),
      ).toBe(5);
    }));

  it("finds the measures made from gaps of one tracked keyword", () =>
    withCleanDb(async () => {
      const { user, project } = await seed();
      const make = (cuid: string, evidence: unknown) =>
        makeAnnotation({
          projectId: project.id,
          userId: user.id,
          cuid,
          date: "2026-12-01",
          kind: "measure",
          evidence,
        });
      const evidence = (
        trackedKeywordId: string,
        source = "page_comparison",
      ) => ({
        source,
        trackedKeywordId,
        comparisonId: "c",
        gapKey: "g",
      });
      await make("hit", evidence("tk-1"));
      await make("other-keyword", evidence("tk-2"));
      await make("other-source", evidence("tk-1", "mcp"));
      await make("no-evidence", null);
      await make("text-evidence", "page_comparison");

      expect(
        (
          await repo.listMeasuresByComparisonKeyword(
            project.id,
            user.id,
            "tk-1",
          )
        ).map((row) => row.cuid),
      ).toEqual(["hit"]);
    }));
});

describeIntegration("annotation.repo: createMeasureWithLinks", () => {
  it("stores the row with its links, ignoring a duplicate link", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      const { row, created } = await repo.createMeasureWithLinks(
        measureValues(seeded),
        ["k1", "k1", "k2"],
        ["/a", "/b"],
      );

      expect(created).toBe(true);
      expect(await linksOf(row.id)).toEqual({
        keywords: ["k1", "k2"],
        pages: ["/a", "/b"],
      });
    }));

  it("returns the existing row for a repeated idempotency key", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      const values = measureValues(seeded, { idempotencyKey: "key-1" });
      const first = await repo.createMeasureWithLinks(values, ["k1"], []);
      const second = await repo.createMeasureWithLinks(
        { ...values, note: "Anderer Titel\n" },
        ["k2"],
        ["/x"],
      );

      expect(first.created).toBe(true);
      expect(second).toMatchObject({ created: false });
      expect(second.row.id).toBe(first.row.id);
      expect(second.row.note).toBe("Titel\nText");
      expect(await db.select().from(performanceAnnotations)).toHaveLength(1);
      expect(await linksOf(first.row.id)).toEqual({
        keywords: ["k1"],
        pages: [],
      });
    }));

  it("makes one row from two parallel creates", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      const values = measureValues(seeded, { idempotencyKey: "race" });
      const results = await Promise.all([
        repo.createMeasureWithLinks(values, ["k"], ["/p"]),
        repo.createMeasureWithLinks(values, ["k"], ["/p"]),
        repo.createMeasureWithLinks(values, ["k"], ["/p"]),
      ]);

      expect(results.filter((result) => result.created)).toHaveLength(1);
      expect(new Set(results.map((result) => result.row.id)).size).toBe(1);
      expect(await db.select().from(performanceAnnotations)).toHaveLength(1);
    }));

  it("allows the same key for another user and for no key at all", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      const other = await makeUser();
      const key = { idempotencyKey: "same" };
      await repo.createMeasureWithLinks(measureValues(seeded, key), [], []);
      const foreign = await repo.createMeasureWithLinks(
        { ...measureValues(seeded, key), userId: other.id },
        [],
        [],
      );
      const a = await repo.createMeasureWithLinks(
        measureValues(seeded),
        [],
        [],
      );
      const b = await repo.createMeasureWithLinks(
        measureValues(seeded),
        [],
        [],
      );

      expect(foreign.created).toBe(true);
      expect(a.created && b.created).toBe(true);
      expect(await db.select().from(performanceAnnotations)).toHaveLength(4);
    }));
});

describeIntegration("annotation.repo: patchMeasureWithLinks", () => {
  async function seedMeasure() {
    const seeded = await seed();
    const row = await makeAnnotation({
      projectId: seeded.project.id,
      userId: seeded.user.id,
      cuid: "measure-1",
      date: "2026-12-01",
      note: "Titel\nText",
      kind: "measure",
      status: "planned",
    });
    await makeAnnotationKeywordLink({ annotationId: row.id, keyword: "alt" });
    await makeAnnotationPageLink({ annotationId: row.id, page: "/alt" });
    return { ...seeded, row };
  }

  const scope = (seeded: Awaited<ReturnType<typeof seedMeasure>>) => ({
    cuid: "measure-1",
    projectId: seeded.project.id,
    userId: seeded.user.id,
  });

  it("hands the stored row to buildPatch and writes the row and the supplied links", () =>
    withCleanDb(async () => {
      const seeded = await seedMeasure();
      let seen: string | undefined;
      const row = await repo.patchMeasureWithLinks({
        ...scope(seeded),
        buildPatch: (current) => {
          seen = current.note;
          return { status: "done", date: "2026-12-12" };
        },
        keywords: ["neu"],
      });

      expect(seen).toBe("Titel\nText");
      expect(row).toMatchObject({ status: "done", date: "2026-12-12" });
      expect(row!.updatedAt.getTime()).toBeGreaterThan(
        seeded.row.updatedAt.getTime(),
      );
      /* Only the keywords were supplied. */
      expect(await linksOf(seeded.row.id)).toEqual({
        keywords: ["neu"],
        pages: ["/alt"],
      });
    }));

  it("replaces a side with nothing when an empty list is supplied", () =>
    withCleanDb(async () => {
      const seeded = await seedMeasure();
      await repo.patchMeasureWithLinks({
        ...scope(seeded),
        buildPatch: () => ({}),
        pages: [],
      });

      expect(await linksOf(seeded.row.id)).toEqual({
        keywords: ["alt"],
        pages: [],
      });
    }));

  it("writes nothing when buildPatch refuses", () =>
    withCleanDb(async () => {
      const seeded = await seedMeasure();
      await expect(
        repo.patchMeasureWithLinks({
          ...scope(seeded),
          buildPatch: () => {
            throw new Error("refused");
          },
          keywords: ["neu"],
          pages: ["/neu"],
        }),
      ).rejects.toThrow("refused");

      const [stored] = await db.select().from(performanceAnnotations);
      expect(stored).toMatchObject({ status: "planned", date: "2026-12-01" });
      expect(await linksOf(seeded.row.id)).toEqual({
        keywords: ["alt"],
        pages: ["/alt"],
      });
    }));

  it("rolls the row back when a link write fails", () =>
    withCleanDb(async () => {
      const seeded = await seedMeasure();
      await expect(
        repo.patchMeasureWithLinks({
          ...scope(seeded),
          buildPatch: () => ({ status: "done" }),
          /* A keyword too long for nothing, but a null byte is refused by Postgres. */
          keywords: ["a\u0000b"],
        }),
      ).rejects.toThrow();

      const [stored] = await db.select().from(performanceAnnotations);
      expect(stored!.status).toBe("planned");
      expect(await linksOf(seeded.row.id)).toEqual({
        keywords: ["alt"],
        pages: ["/alt"],
      });
    }));

  it("finds nothing for a plain note, a foreign user or project", () =>
    withCleanDb(async () => {
      const seeded = await seedMeasure();
      const other = await makeUser();
      const otherProject = await makeProject({ userId: seeded.user.id });
      await makeAnnotation({
        projectId: seeded.project.id,
        userId: seeded.user.id,
        cuid: "plain",
        date: "2026-12-01",
      });
      const patch = { buildPatch: () => ({ status: "done" }) };

      expect(
        await repo.patchMeasureWithLinks({
          ...scope(seeded),
          cuid: "plain",
          ...patch,
        }),
      ).toBeUndefined();
      expect(
        await repo.patchMeasureWithLinks({
          ...scope(seeded),
          userId: other.id,
          ...patch,
        }),
      ).toBeUndefined();
      expect(
        await repo.patchMeasureWithLinks({
          ...scope(seeded),
          projectId: otherProject.id,
          ...patch,
        }),
      ).toBeUndefined();
    }));
});
