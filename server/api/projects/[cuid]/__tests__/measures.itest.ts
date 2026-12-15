import { eq } from "drizzle-orm";
import type { EventHandler } from "h3";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  performanceAnnotationKeywords,
  performanceAnnotationPages,
  performanceAnnotations,
} from "#server/db/schema.postgres";
import { isoDay, shiftIsoDate } from "#server/services/annotations/window";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeAnnotation,
  makeAnnotationKeywordLink,
  makeDaily,
  makeDailyPage,
  makeDailyQuery,
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { seedFinishedComparison } from "#server/test/measure-seed";
import type {
  ComparisonMeasuresResponse,
  MeasureCountResponse,
  MeasureCreateResponse,
  MeasureResponse,
  MeasuresResponse,
} from "~~/shared/types/measures";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

const today = () => isoDay(new Date());

const handlers = {} as {
  list: EventHandler;
  count: EventHandler;
  create: EventHandler;
  patch: EventHandler;
  gapMap: EventHandler;
  notes: EventHandler;
  timeline: EventHandler;
};

beforeAll(async () => {
  const load = async (module: Promise<{ default: unknown }>) =>
    (await module).default as EventHandler;
  handlers.list = await load(
    import("#server/api/projects/[cuid]/measures.get"),
  );
  handlers.count = await load(
    import("#server/api/projects/[cuid]/measures/count.get"),
  );
  handlers.create = await load(
    import("#server/api/projects/[cuid]/measures.post"),
  );
  handlers.patch = await load(
    import("#server/api/projects/[cuid]/measures/[measureCuid].patch"),
  );
  handlers.gapMap = await load(
    import("#server/api/projects/[cuid]/page-comparisons/[comparisonId]/measures.get"),
  );
  handlers.notes = await load(
    import("#server/api/projects/[cuid]/annotations.get"),
  );
  handlers.timeline = await load(
    import("#server/api/projects/[cuid]/annotations/timeline.get"),
  );
});

/** Two users, each with a project; the first is signed in. */
async function seed() {
  const a = await makeUser({ id: "measure-a" });
  const b = await makeUser({ id: "measure-b" });
  const projectA = await makeProject({ userId: a.id, cuid: "measure-pa" });
  const projectB = await makeProject({ userId: b.id, cuid: "measure-pb" });
  await mockSession(a.id);
  return { a, b, projectA, projectB };
}

const list = (cuid = "measure-pa") =>
  callEndpoint<MeasuresResponse>(handlers.list, { params: { cuid } });
const create = (body: unknown, cuid = "measure-pa") =>
  callEndpoint<MeasureCreateResponse>(handlers.create, {
    method: "POST",
    params: { cuid },
    body,
  });
const patch = (measureCuid: string, body: unknown, cuid = "measure-pa") =>
  callEndpoint<MeasureResponse>(handlers.patch, {
    method: "PATCH",
    params: { cuid, measureCuid },
    body,
  });
const gapMap = (comparisonId: string, cuid = "measure-pa") =>
  callEndpoint<ComparisonMeasuresResponse>(handlers.gapMap, {
    params: { cuid, comparisonId },
  });

async function statusOf(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return (error as { statusCode: number }).statusCode;
  }
  return 200;
}

const rows = () =>
  db.select().from(performanceAnnotations).orderBy(performanceAnnotations.id);

/** A stored measure of the signed-in user. */
const makeMeasure = (
  seeded: Awaited<ReturnType<typeof seed>>,
  input: Partial<Parameters<typeof makeAnnotation>[0]> = {},
) =>
  makeAnnotation({
    projectId: seeded.projectA.id,
    userId: seeded.a.id,
    date: "2026-12-01",
    kind: "measure",
    status: "planned",
    note: "Titel\nBeschreibung",
    ...input,
  });

describeIntegration("measure endpoints: access", () => {
  const calls = (cuid: string) =>
    [
      ["list", () => list(cuid)],
      ["count", () => callEndpoint(handlers.count, { params: { cuid } })],
      ["create", () => create({ title: "Neu" }, cuid)],
      ["patch", () => patch("m-1", { priority: "low" }, cuid)],
      ["gap map", () => gapMap("c-1", cuid)],
    ] as const;

  it("answers 401 without a session", () =>
    withCleanDb(async () => {
      await seed();
      await mockSession(null);
      for (const [name, call] of calls("measure-pa")) {
        expect(await statusOf(call), name).toBe(401);
      }
    }));

  it("answers 404 for a foreign and an unknown project and writes nothing", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      await makeMeasure(seeded, { cuid: "m-1" });
      const before = await rows();
      await mockSession(seeded.b.id);
      for (const cuid of ["measure-pa", "measure-unknown"]) {
        for (const [name, call] of calls(cuid)) {
          expect(await statusOf(call), `${name} ${cuid}`).toBe(404);
        }
      }
      expect(await rows()).toEqual(before);
    }));

  it("answers 404 for a foreign measure, an unknown one and a plain note", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      await makeAnnotation({
        projectId: seeded.projectB.id,
        userId: seeded.b.id,
        cuid: "m-foreign",
        date: "2026-12-01",
        kind: "measure",
        status: "planned",
      });
      await makeAnnotation({
        projectId: seeded.projectA.id,
        userId: seeded.a.id,
        cuid: "plain-note",
        date: "2026-12-01",
      });
      const before = await rows();

      for (const cuid of ["m-foreign", "m-unknown", "plain-note"]) {
        expect(
          await statusOf(() => patch(cuid, { priority: "low" })),
          cuid,
        ).toBe(404);
      }
      /* Not even through the foreign project. */
      expect(
        await statusOf(() =>
          patch("m-foreign", { priority: "low" }, "measure-pb"),
        ),
      ).toBe(404);
      expect(await rows()).toEqual(before);
    }));

  it("lists only the own project's own measures, not notes", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      await makeMeasure(seeded, { cuid: "m-mine" });
      await makeAnnotation({
        projectId: seeded.projectA.id,
        userId: seeded.a.id,
        date: "2026-12-01",
      });
      await makeAnnotation({
        projectId: seeded.projectB.id,
        userId: seeded.b.id,
        date: "2026-12-01",
        kind: "measure",
        status: "planned",
      });

      expect((await list()).measures.map((m) => m.id)).toEqual(["m-mine"]);
    }));
});

describeIntegration("measure endpoints: reading", () => {
  it("lists newest created first with the stored values read leniently", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      const at = (day: string) => new Date(`${day}T10:00:00.000Z`);
      await makeMeasure(seeded, {
        cuid: "old",
        createdAt: at("2026-12-01"),
        note: "Alt",
      });
      const junk = await makeMeasure(seeded, {
        cuid: "junk",
        createdAt: at("2026-12-05"),
        status: null,
        priority: "dringend",
        evidence: { source: "page_comparison" },
        note: "Zeile eins\nZeile zwei\n\nZeile drei",
      });
      await makeAnnotationKeywordLink({
        annotationId: junk.id,
        keyword: "unbekanntes keyword",
      });

      const { measures } = await list();
      expect(measures.map((m) => m.id)).toEqual(["junk", "old"]);
      expect(measures[0]).toMatchObject({
        title: "Zeile eins",
        description: "Zeile zwei\n\nZeile drei",
        status: "planned",
        priority: null,
        evidence: null,
        effect: null,
        doneOn: null,
        keywords: [{ text: "unbekanntes keyword", trackedId: null }],
      });
    }));

  it("names the tracked keyword and the known page of a link", () =>
    withCleanDb(async () => {
      const seeded = await seedFinishedComparison();
      await mockSession(seeded.user.id);
      const page = await makePage({
        projectId: seeded.project.id,
        url: "https://meine-seite.example/hochzeit/",
      });
      const measure = await makeAnnotation({
        projectId: seeded.project.id,
        userId: seeded.user.id,
        date: "2026-12-01",
        kind: "measure",
        status: "planned",
      });
      await makeAnnotationKeywordLink({
        annotationId: measure.id,
        keyword: "  Hochzeitsfotograf   Jena ",
      });
      await db
        .insert(performanceAnnotationPages)
        .values({ annotationId: measure.id, page: page.url });

      const result = await callEndpoint<MeasuresResponse>(handlers.list, {
        params: { cuid: seeded.project.cuid },
      });
      expect(result.measures[0]!.keywords).toEqual([
        { text: "  Hochzeitsfotograf   Jena ", trackedId: seeded.tracked.cuid },
      ]);
      expect(result.measures[0]!.pages).toEqual([
        { url: page.url, pageId: page.cuid },
      ]);
    }));

  it("counts the active measures", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      for (const [cuid, status] of [
        ["m-1", "planned"],
        ["m-2", "suggested"],
        ["m-3", "in_progress"],
        ["m-4", null],
        ["m-5", "done"],
        ["m-6", "dismissed"],
      ] as const) {
        await makeMeasure(seeded, { cuid, status });
      }
      await makeAnnotation({
        projectId: seeded.projectA.id,
        userId: seeded.a.id,
        date: "2026-12-01",
      });

      expect(
        await callEndpoint<MeasureCountResponse>(handlers.count, {
          params: { cuid: "measure-pa" },
        }),
      ).toEqual({ count: 4 });
    }));

  it("computes the effect of a done measure on its pages", () =>
    withCleanDb(async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
      try {
        const seeded = await seed();
        const property = await makeGscProperty({
          projectId: seeded.projectA.id,
          userId: seeded.a.id,
        });
        const url = "https://meine-seite.example/a/";
        /* Done on 2026-06-20; D+17 makes D+14 final. */
        for (let offset = -14; offset <= 17; offset += 1) {
          const date = shiftIsoDate("2026-06-20", offset);
          await makeDaily({ propertyId: property.id, date, clicks: 100 });
          if (offset !== 0 && Math.abs(offset) <= 14) {
            await makeDailyPage({
              propertyId: property.id,
              date,
              pageUrl: url,
              clicks: offset < 0 ? 2 : 3,
              impressions: 100,
              position: offset < 0 ? 12 : 8,
            });
          }
        }
        const measure = await makeMeasure(seeded, {
          cuid: "done-1",
          status: "done",
          date: "2026-06-20",
        });
        await db
          .insert(performanceAnnotationPages)
          .values({ annotationId: measure.id, page: url });

        const [dto] = (await list()).measures;
        expect(dto!.doneOn).toBe("2026-06-20");
        expect(dto!.effect).toEqual({
          basis: "pages",
          clicks: {
            status: "complete",
            before: 28,
            after: 42,
            deltaPercent: 50,
          },
          position: { before: 12, after: 8 },
          completeFrom: "2026-07-05",
        });
      } finally {
        vi.useRealTimers();
      }
    }));

  it("reads keywords case-insensitively, keeps measures apart and tells no-data from no-property", () =>
    withCleanDb(async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
      try {
        const seeded = await seed();
        const property = await makeGscProperty({
          projectId: seeded.projectA.id,
          userId: seeded.a.id,
        });
        const url = "https://meine-seite.example/taufe/";
        /* Search Console stores the query in lower case. */
        const query = "hochzeitsfotograf jena";
        for (let offset = 0; offset <= 36; offset += 1) {
          const date = shiftIsoDate("2026-06-06", offset);
          await makeDaily({ propertyId: property.id, date, clicks: 100 });
          const early = date <= "2026-06-20";
          await makeDailyQuery({
            propertyId: property.id,
            date,
            query,
            clicks: early ? 4 : 6,
            impressions: 100,
            position: early ? 10 : 6,
          });
          /* The page's own position must not leak into the keyword one. */
          await makeDailyPage({
            propertyId: property.id,
            date,
            pageUrl: url,
            clicks: date < "2026-06-25" ? 2 : 3,
            impressions: 100,
            position: date < "2026-06-25" ? 30 : 25,
          });
        }
        const link = async (
          id: number,
          keywords: string[],
          pages: string[] = [],
        ) => {
          for (const keyword of keywords) {
            await makeAnnotationKeywordLink({ annotationId: id, keyword });
          }
          for (const page of pages) {
            await db
              .insert(performanceAnnotationPages)
              .values({ annotationId: id, page });
          }
        };
        const byKeyword = await makeMeasure(seeded, {
          cuid: "by-keyword",
          status: "done",
          date: "2026-06-20",
        });
        await link(byKeyword.id, ["Hochzeitsfotograf Jena"]);
        const byBoth = await makeMeasure(seeded, {
          cuid: "by-both",
          status: "done",
          date: "2026-06-25",
        });
        await link(byBoth.id, ["Hochzeitsfotograf Jena"], [url]);
        const unknown = await makeMeasure(seeded, {
          cuid: "unknown-keyword",
          status: "done",
          date: "2026-06-20",
        });
        await link(unknown.id, ["Ganz anderes Keyword"]);

        const bare = await makeProject({
          userId: seeded.a.id,
          cuid: "measure-bare",
        });
        const withoutProperty = await makeAnnotation({
          projectId: bare.id,
          userId: seeded.a.id,
          cuid: "no-property",
          date: "2026-06-20",
          kind: "measure",
          status: "done",
        });
        await link(withoutProperty.id, ["Hochzeitsfotograf Jena"]);

        const effects = new Map(
          (await list()).measures.map((m) => [m.id, m.effect]),
        );
        expect(effects.get("by-keyword")).toEqual({
          basis: "keywords",
          clicks: {
            status: "complete",
            before: 56,
            after: 84,
            deltaPercent: 50,
          },
          position: { before: 10, after: 6 },
          completeFrom: "2026-07-05",
        });
        /* Clicks of the page, position of the keyword: 10 days at 10 and 4 at 6. */
        expect(effects.get("by-both")).toEqual({
          basis: "pages",
          clicks: {
            status: "complete",
            before: 28,
            after: 42,
            deltaPercent: 50,
          },
          position: { before: 8.9, after: 6 },
          completeFrom: "2026-07-10",
        });
        expect(effects.get("unknown-keyword")?.clicks.status).toBe("no-data");
        expect(
          (await list("measure-bare")).measures[0]!.effect?.clicks.status,
        ).toBe("no-property");
      } finally {
        vi.useRealTimers();
      }
    }));

  it("still lists measures when one is done on an absurdly early day", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      await makeGscProperty({
        projectId: seeded.projectA.id,
        userId: seeded.a.id,
      });
      const early = await makeMeasure(seeded, {
        cuid: "early",
        status: "done",
        date: "0001-01-05",
      });
      await makeAnnotationKeywordLink({
        annotationId: early.id,
        keyword: "Hochzeitsfotograf Jena",
      });
      await makeMeasure(seeded, { cuid: "normal", status: "done" });

      expect((await list()).measures.map((m) => m.id).sort()).toEqual([
        "early",
        "normal",
      ]);
    }));
});

describeIntegration("measure endpoints: create", () => {
  it("makes a plain planned measure dated today", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      const result = await create({
        title: "  Titel anpassen ",
        description: " Mehr Text \n in zwei Zeilen ",
        priority: "high",
        keywords: ["k1", "k1", " k2 "],
        pages: ["https://a.example/x"],
      });

      expect(result.created).toBe(true);
      expect(result.measure).toMatchObject({
        title: "Titel anpassen",
        description: "Mehr Text \n in zwei Zeilen",
        status: "planned",
        priority: "high",
        doneOn: null,
        evidence: null,
        effect: null,
        keywords: [
          { text: "k1", trackedId: null },
          { text: "k2", trackedId: null },
        ],
        pages: [{ url: "https://a.example/x", pageId: null }],
      });
      const [row] = await rows();
      expect(row).toMatchObject({
        cuid: result.measure.id,
        projectId: seeded.projectA.id,
        userId: seeded.a.id,
        kind: "measure",
        status: "planned",
        date: today(),
        note: "Titel anpassen\nMehr Text \n in zwei Zeilen",
        idempotencyKey: null,
        evidence: null,
      });
    }));

  it("stores an empty description as the title and a line break", () =>
    withCleanDb(async () => {
      await seed();
      const { measure } = await create({ title: "Nur Titel" });
      expect(measure.description).toBe("");
      expect((await rows())[0]!.note).toBe("Nur Titel");
      expect(measure.priority).toBeNull();
    }));

  it("makes a done measure dated by doneOn, or today", () =>
    withCleanDb(async () => {
      await seed();
      const dated = await create({
        title: "Erledigt",
        status: "done",
        doneOn: "2026-11-30",
      });
      const undated = await create({ title: "Heute", status: "done" });

      expect(dated.measure).toMatchObject({
        status: "done",
        doneOn: "2026-11-30",
      });
      expect(undated.measure.doneOn).toBe(today());
    }));

  it("refuses a doneOn in the future and one without the status done", () =>
    withCleanDb(async () => {
      await seed();
      const day = (offset: number) => shiftIsoDate(today(), offset);

      expect(
        await statusOf(() =>
          create({ title: "x", status: "done", doneOn: day(2) }),
        ),
      ).toBe(400);
      /* One day of slack for time zones. */
      expect(
        await statusOf(() =>
          create({ title: "x", status: "done", doneOn: day(1) }),
        ),
      ).toBe(200);
      expect(
        await statusOf(() =>
          create({ title: "x", status: "done", doneOn: "2026-02-30" }),
        ),
      ).toBe(400);
      expect(
        await statusOf(() => create({ title: "x", doneOn: "2026-11-30" })),
      ).toBe(400);
      expect(
        await statusOf(() =>
          create({ title: "x", status: "in_progress", doneOn: "2026-11-30" }),
        ),
      ).toBe(400);
      expect(await rows()).toHaveLength(1);
    }));

  it("refuses a doneOn before the year 2000", () =>
    withCleanDb(async () => {
      await seed();
      for (const doneOn of ["1999-12-31", "0001-01-05", "0000-01-01"]) {
        expect(
          await statusOf(() => create({ title: "x", status: "done", doneOn })),
          doneOn,
        ).toBe(400);
      }
      expect(
        await statusOf(() =>
          create({ title: "x", status: "done", doneOn: "2000-01-01" }),
        ),
      ).toBe(200);
      expect(await rows()).toHaveLength(1);
    }));

  it("refuses bodies that do not fit, and writes nothing", () =>
    withCleanDb(async () => {
      await seed();
      for (const body of [
        {},
        { title: "" },
        { title: "   " },
        { title: "a\nb" },
        { title: "x".repeat(151) },
        { title: "x", description: "y".repeat(801) },
        { title: "x", status: "dismissed" },
        { title: "x", status: "suggested" },
        { title: "x", priority: "urgent" },
        { title: "x", doneOn: "30.11.2026" },
        { title: "x", kind: "note" },
        { title: "x", keywords: "k1" },
        { title: "x", comparison: { id: "c" } },
        { title: "x", comparison: { id: "c", gapKey: "g", extra: 1 } },
      ]) {
        expect(await statusOf(() => create(body)), JSON.stringify(body)).toBe(
          400,
        );
      }
      expect(await rows()).toHaveLength(0);
    }));

  it("keeps a comma in a page url", () =>
    withCleanDb(async () => {
      await seed();
      const url = "https://a.example/suche?farben=rot,blau";
      const { measure } = await create({
        title: "x",
        keywords: ["a, b"],
        pages: [url],
      });

      expect(measure.pages.map((p) => p.url)).toEqual([url]);
      expect(measure.keywords.map((k) => k.text)).toEqual(["a, b"]);
      const links = await db.select().from(performanceAnnotationPages);
      expect(links.map((link) => link.page)).toEqual([url]);
    }));
});

describeIntegration("measure endpoints: create from a comparison", () => {
  it("builds the evidence on the server and takes keyword and own page", () =>
    withCleanDb(async () => {
      const seeded = await seedFinishedComparison();
      await mockSession(seeded.user.id);
      const call = (body: unknown) => create(body, seeded.project.cuid);
      const dto = await callEndpoint<{
        derived: { gaps: { key: string; area: string; values: unknown[] }[] };
      }>(
        (
          await import("#server/api/projects/[cuid]/page-comparisons/[comparisonId].get")
        ).default as unknown as EventHandler,
        {
          params: {
            cuid: seeded.project.cuid,
            comparisonId: seeded.comparison.cuid,
          },
        },
      );
      const gap = dto.derived.gaps[0]!;

      const result = await call({
        title: "Mehr Text schreiben",
        comparison: { id: seeded.comparison.cuid, gapKey: gap.key },
      });

      expect(result.created).toBe(true);
      expect(result.measure.evidence).toEqual({
        source: "page_comparison",
        comparisonId: seeded.comparison.cuid,
        trackedKeywordId: seeded.tracked.cuid,
        gapKey: gap.key,
        area: gap.area,
        comparedAt: expect.any(String),
        pages: [
          { domain: "meine-seite.example", rank: null },
          { domain: "rivale-beispiel.de", rank: null },
        ],
        values: gap.values,
        ownWorse: expect.any(Boolean),
      });
      expect(result.measure.keywords).toEqual([
        { text: seeded.tracked.keyword, trackedId: seeded.tracked.cuid },
      ]);
      expect(result.measure.pages.map((p) => p.url)).toEqual([
        "https://meine-seite.example/hochzeit/",
      ]);
      const [row] = await rows();
      expect(row).toMatchObject({
        idempotencyKey: `page-comparison:${seeded.comparison.cuid}:${gap.key}`,
        kind: "measure",
      });
    }));

  it("answers a repeat with the same measure and created false", () =>
    withCleanDb(async () => {
      const seeded = await seedFinishedComparison();
      await mockSession(seeded.user.id);
      const gapKey = await firstGapKey(seeded);
      const body = {
        title: "Erster Titel",
        comparison: { id: seeded.comparison.cuid, gapKey },
      };

      const first = await create(body, seeded.project.cuid);
      const again = await create(
        { ...body, title: "Anderer Titel", priority: "low" },
        seeded.project.cuid,
      );

      expect(first.created).toBe(true);
      expect(again.created).toBe(false);
      expect(again.measure.id).toBe(first.measure.id);
      expect(again.measure.title).toBe("Erster Titel");
      expect(await rows()).toHaveLength(1);
    }));

  it("makes a new measure when a client turned the earlier one into a note", () =>
    withCleanDb(async () => {
      const seeded = await seedFinishedComparison();
      await mockSession(seeded.user.id);
      const gapKey = await firstGapKey(seeded);
      const body = {
        title: "Neu",
        comparison: { id: seeded.comparison.cuid, gapKey },
      };
      const first = await create(body, seeded.project.cuid);
      await db
        .update(performanceAnnotations)
        .set({ kind: "note" })
        .where(eq(performanceAnnotations.cuid, first.measure.id));

      const again = await create(body, seeded.project.cuid);

      expect(again.created).toBe(true);
      expect(again.measure.id).not.toBe(first.measure.id);
      expect((await rows()).map((row) => row.kind)).toEqual([
        "note",
        "measure",
      ]);
      expect(
        (await gapMap(seeded.comparison.cuid, seeded.project.cuid)).measures[
          gapKey
        ]?.id,
      ).toBe(again.measure.id);
    }));

  it("makes one row from two parallel creates", () =>
    withCleanDb(async () => {
      const seeded = await seedFinishedComparison();
      await mockSession(seeded.user.id);
      const gapKey = await firstGapKey(seeded);
      const body = {
        title: "Parallel",
        comparison: { id: seeded.comparison.cuid, gapKey },
      };

      const results = await Promise.all([
        create(body, seeded.project.cuid),
        create(body, seeded.project.cuid),
        create(body, seeded.project.cuid),
      ]);

      expect(results.filter((r) => r.created)).toHaveLength(1);
      expect(new Set(results.map((r) => r.measure.id)).size).toBe(1);
      expect(await rows()).toHaveLength(1);
      expect(
        await db.select().from(performanceAnnotationKeywords),
      ).toHaveLength(1);
    }));

  it("answers 404 for an unknown gap, an unknown comparison and a foreign one", () =>
    withCleanDb(async () => {
      const seeded = await seedFinishedComparison();
      const stranger = await makeUser();
      const strangerProject = await makeProject({ userId: stranger.id });
      await mockSession(seeded.user.id);
      const gapKey = await firstGapKey(seeded);
      const make = (id: string, key: string, cuid = seeded.project.cuid) =>
        statusOf(() =>
          create({ title: "x", comparison: { id, gapKey: key } }, cuid),
        );

      expect(await make(seeded.comparison.cuid, "no.such.gap")).toBe(404);
      expect(await make("no-such-comparison", gapKey)).toBe(404);
      /* A comparison of another project is not found through this one. */
      await mockSession(stranger.id);
      expect(
        await make(seeded.comparison.cuid, gapKey, strangerProject.cuid),
      ).toBe(404);
      expect(await rows()).toHaveLength(0);
    }));

  it("takes keywords and pages from the body when it has them", () =>
    withCleanDb(async () => {
      const seeded = await seedFinishedComparison();
      await mockSession(seeded.user.id);
      const gapKey = await firstGapKey(seeded);

      const { measure } = await create(
        {
          title: "x",
          keywords: [],
          pages: ["https://meine-seite.example/anders/"],
          comparison: { id: seeded.comparison.cuid, gapKey },
        },
        seeded.project.cuid,
      );

      expect(measure.keywords).toEqual([]);
      expect(measure.pages.map((p) => p.url)).toEqual([
        "https://meine-seite.example/anders/",
      ]);
    }));
});

async function firstGapKey(seeded: {
  project: { cuid: string };
  comparison: { cuid: string };
}) {
  const dto = await callEndpoint<{ derived: { gaps: { key: string }[] } }>(
    (
      await import("#server/api/projects/[cuid]/page-comparisons/[comparisonId].get")
    ).default as unknown as EventHandler,
    {
      params: {
        cuid: seeded.project.cuid,
        comparisonId: seeded.comparison.cuid,
      },
    },
  );
  const key = dto.derived.gaps[0]?.key;
  if (!key) throw new Error("the seeded comparison has no gap");
  return key;
}

describeIntegration("measure endpoints: patch", () => {
  it("changes each field and keeps the rest", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      const row = await makeMeasure(seeded, {
        cuid: "m-1",
        priority: "low",
      });
      await makeAnnotationKeywordLink({ annotationId: row.id, keyword: "alt" });
      await db
        .insert(performanceAnnotationPages)
        .values({ annotationId: row.id, page: "/alt" });

      const title = await patch("m-1", { title: " Neuer Titel " });
      expect(title.measure).toMatchObject({
        title: "Neuer Titel",
        description: "Beschreibung",
        status: "planned",
        priority: "low",
        keywords: [{ text: "alt", trackedId: null }],
        pages: [{ url: "/alt", pageId: null }],
      });

      const description = await patch("m-1", {
        description: "Neu\nmehrzeilig",
      });
      expect(description.measure).toMatchObject({
        title: "Neuer Titel",
        description: "Neu\nmehrzeilig",
      });

      expect(
        (await patch("m-1", { description: "" })).measure.description,
      ).toBe("");
      expect(
        (await patch("m-1", { status: "in_progress" })).measure.status,
      ).toBe("in_progress");
      expect(
        (await patch("m-1", { priority: "critical" })).measure.priority,
      ).toBe("critical");
      expect(
        (await patch("m-1", { priority: null })).measure.priority,
      ).toBeNull();

      const links = await patch("m-1", {
        keywords: ["k1", "k2", "k1"],
        pages: [],
      });
      expect(links.measure.keywords.map((k) => k.text)).toEqual(["k1", "k2"]);
      expect(links.measure.pages).toEqual([]);

      const only = await patch("m-1", { pages: ["https://a.example/"] });
      expect(only.measure.keywords.map((k) => k.text)).toEqual(["k1", "k2"]);
      expect(only.measure.pages.map((p) => p.url)).toEqual([
        "https://a.example/",
      ]);

      const [stored] = await rows();
      expect(stored).toMatchObject({
        note: "Neuer Titel",
        status: "in_progress",
        priority: null,
        date: "2026-12-01",
      });
    }));

  it("keeps a comma in a page url", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      await makeMeasure(seeded, { cuid: "m-1" });
      const url = "https://a.example/suche?farben=rot,blau";

      const { measure } = await patch("m-1", { pages: [url, url] });

      expect(measure.pages.map((p) => p.url)).toEqual([url]);
      expect(
        (await db.select().from(performanceAnnotationPages)).map((l) => l.page),
      ).toEqual([url]);
    }));

  it("dates a measure that becomes done by doneOn, or today", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      await makeMeasure(seeded, { cuid: "m-1" });
      await makeMeasure(seeded, { cuid: "m-2", status: null });
      await makeMeasure(seeded, { cuid: "m-3", status: "suggested" });

      const dated = await patch("m-1", {
        status: "done",
        doneOn: "2026-11-30",
      });
      expect(dated.measure).toMatchObject({
        status: "done",
        doneOn: "2026-11-30",
      });
      expect((await patch("m-2", { status: "done" })).measure.doneOn).toBe(
        today(),
      );
      expect((await patch("m-3", { status: "done" })).measure.doneOn).toBe(
        today(),
      );
    }));

  it("moves the day of a done measure and keeps it otherwise", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      await makeMeasure(seeded, {
        cuid: "m-1",
        status: "done",
        date: "2026-12-05",
      });

      expect((await patch("m-1", { priority: "high" })).measure.doneOn).toBe(
        "2026-12-05",
      );
      expect((await patch("m-1", { status: "done" })).measure.doneOn).toBe(
        "2026-12-05",
      );
      expect(
        (await patch("m-1", { doneOn: "2026-12-06" })).measure.doneOn,
      ).toBe("2026-12-06");
    }));

  it("resets the day to the day of creation when a measure leaves done", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      for (const status of ["planned", "in_progress", "dismissed"] as const) {
        await makeMeasure(seeded, {
          cuid: `m-${status}`,
          status: "done",
          date: "2026-12-05",
          createdAt: new Date("2026-11-02T10:00:00.000Z"),
        });
        const { measure } = await patch(`m-${status}`, { status });
        expect(measure.status, status).toBe(status);
        expect(measure.doneOn).toBeNull();
      }
      expect((await rows()).map((row) => row.date)).toEqual([
        "2026-11-02",
        "2026-11-02",
        "2026-11-02",
      ]);
    }));

  it("refuses a doneOn in the future or without the status done", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      await makeMeasure(seeded, { cuid: "open" });
      await makeMeasure(seeded, {
        cuid: "done",
        status: "done",
        date: "2026-12-05",
      });
      const before = await rows();

      expect(
        await statusOf(() =>
          patch("done", { doneOn: shiftIsoDate(today(), 2) }),
        ),
      ).toBe(400);
      expect(
        await statusOf(() =>
          patch("open", { status: "done", doneOn: shiftIsoDate(today(), 2) }),
        ),
      ).toBe(400);
      expect(
        await statusOf(() => patch("open", { doneOn: "2026-12-05" })),
      ).toBe(400);
      expect(
        await statusOf(() =>
          patch("done", { status: "planned", doneOn: "2026-12-05" }),
        ),
      ).toBe(400);
      expect(await rows()).toEqual(before);
    }));

  it("refuses a doneOn before the year 2000", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      await makeMeasure(seeded, { cuid: "done", status: "done" });
      const before = await rows();

      for (const doneOn of ["1999-12-31", "0001-01-05", "0000-01-01"]) {
        expect(await statusOf(() => patch("done", { doneOn })), doneOn).toBe(
          400,
        );
      }
      expect(await rows()).toEqual(before);
    }));

  it("refuses bodies that do not fit", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      await makeMeasure(seeded, { cuid: "m-1" });
      for (const body of [
        {},
        { unknown: 1 },
        { title: "" },
        { title: "a\nb" },
        { title: "x".repeat(151) },
        { description: "y".repeat(801) },
        { status: "suggested" },
        { status: "open" },
        { priority: "urgent" },
        { doneOn: "heute" },
        { kind: "note" },
        { keywords: [1] },
      ]) {
        expect(
          await statusOf(() => patch("m-1", body)),
          JSON.stringify(body),
        ).toBe(400);
      }
    }));

  it("does not let two edits of title and description overwrite each other", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      await makeMeasure(seeded, { cuid: "m-1" });

      await Promise.all([
        patch("m-1", { title: "Neuer Titel" }),
        patch("m-1", { description: "Neue Beschreibung" }),
      ]);

      expect((await rows())[0]!.note).toBe("Neuer Titel\nNeue Beschreibung");
    }));

  it("stays a measure of the same project and user", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      await makeMeasure(seeded, { cuid: "m-1" });
      await patch("m-1", { status: "done" });
      const [row] = await db
        .select()
        .from(performanceAnnotations)
        .where(eq(performanceAnnotations.cuid, "m-1"));
      expect(row).toMatchObject({
        kind: "measure",
        projectId: seeded.projectA.id,
        userId: seeded.a.id,
      });
    }));
});

describeIntegration("measure endpoints: the gaps of a comparison", () => {
  async function twoComparisons() {
    const first = await seedFinishedComparison();
    const second = await seedFinishedComparison(first);
    await mockSession(first.user.id);
    const gapKey = await firstGapKey({
      project: first.project,
      comparison: first.comparison,
    });
    const make = (comparisonCuid: string, title: string) =>
      create(
        { title, comparison: { id: comparisonCuid, gapKey } },
        first.project.cuid,
      );
    const map = (comparisonCuid: string) =>
      gapMap(comparisonCuid, first.project.cuid);
    return { first, second, gapKey, make, map };
  }

  it("is empty without measures and 404 for an unknown comparison", () =>
    withCleanDb(async () => {
      const { first, map } = await twoComparisons();
      expect(await map(first.comparison.cuid)).toEqual({ measures: {} });
      expect(await statusOf(() => map("unknown"))).toBe(404);
    }));

  it("gives the measure made from this comparison, whatever its status", () =>
    withCleanDb(async () => {
      const { first, gapKey, make, map } = await twoComparisons();
      const { measure } = await make(first.comparison.cuid, "Eigene");

      expect(await map(first.comparison.cuid)).toEqual({
        measures: {
          [gapKey]: { id: measure.id, title: "Eigene", status: "planned" },
        },
      });
      for (const status of ["done", "dismissed"] as const) {
        await patch(measure.id, { status }, first.project.cuid);
        expect(
          (await map(first.comparison.cuid)).measures[gapKey]?.status,
        ).toBe(status);
      }
    }));

  it("shows an active measure of another comparison, not a done or dismissed one", () =>
    withCleanDb(async () => {
      const { first, second, gapKey, make, map } = await twoComparisons();
      const { measure } = await make(first.comparison.cuid, "Von der ersten");

      expect(await map(second.comparison.cuid)).toEqual({
        measures: {
          [gapKey]: {
            id: measure.id,
            title: "Von der ersten",
            status: "planned",
          },
        },
      });
      for (const status of ["done", "dismissed"] as const) {
        await patch(measure.id, { status }, first.project.cuid);
        expect(await map(second.comparison.cuid)).toEqual({ measures: {} });
      }
    }));

  it("prefers the own comparison's measure over the newest other one", () =>
    withCleanDb(async () => {
      const { first, second, gapKey, make, map } = await twoComparisons();
      const own = await make(first.comparison.cuid, "Eigene");
      await make(second.comparison.cuid, "Neuere der zweiten");

      expect((await map(first.comparison.cuid)).measures[gapKey]?.id).toBe(
        own.measure.id,
      );
      /* And the other way round: each comparison shows its own. */
      expect((await map(second.comparison.cuid)).measures[gapKey]?.title).toBe(
        "Neuere der zweiten",
      );
    }));

  it("takes the newest of several other active measures and skips junk evidence", () =>
    withCleanDb(async () => {
      const { first, second, gapKey, map } = await twoComparisons();
      const evidence = (comparisonId: string) => ({
        source: "page_comparison",
        comparisonId,
        trackedKeywordId: first.tracked.cuid,
        gapKey,
        area: "content",
        comparedAt: "2026-12-01T00:00:00.000Z",
        pages: [],
        values: [],
      });
      const make = (cuid: string, createdAt: string, extra: object) =>
        makeAnnotation({
          projectId: first.project.id,
          userId: first.user.id,
          cuid,
          date: "2026-12-01",
          kind: "measure",
          status: "planned",
          note: cuid,
          createdAt: new Date(createdAt),
          ...extra,
        });
      await make("older", "2026-12-01T10:00:00Z", {
        evidence: evidence("other-1"),
      });
      await make("newer", "2026-12-05T10:00:00Z", {
        evidence: evidence("other-2"),
      });
      await make("junk", "2026-12-09T10:00:00Z", {
        evidence: {
          source: "page_comparison",
          trackedKeywordId: first.tracked.cuid,
        },
      });

      expect((await map(second.comparison.cuid)).measures[gapKey]?.id).toBe(
        "newer",
      );
    }));

  it("does not show measures of another user or keyword", () =>
    withCleanDb(async () => {
      const { first, gapKey, make, map } = await twoComparisons();
      await make(first.comparison.cuid, "Meine");
      const other = await makeUser();
      await makeAnnotation({
        projectId: first.project.id,
        userId: other.id,
        date: "2026-12-01",
        kind: "measure",
        status: "planned",
        evidence: {
          source: "page_comparison",
          comparisonId: first.comparison.cuid,
          trackedKeywordId: first.tracked.cuid,
          gapKey: "fremd",
          area: "content",
          comparedAt: "2026-12-01T00:00:00.000Z",
          pages: [],
          values: [],
        },
      });

      expect(Object.keys((await map(first.comparison.cuid)).measures)).toEqual([
        gapKey,
      ]);
    }));
});

describeIntegration("measure endpoints: notes", () => {
  it("shows an open measure neither in the notes, the timeline nor its total, and a done one in all", () =>
    withCleanDb(async () => {
      const seeded = await seed();
      await makeAnnotation({
        projectId: seeded.projectA.id,
        userId: seeded.a.id,
        cuid: "note",
        date: "2026-12-01",
        note: "Eine Notiz",
      });
      const open = await create({ title: "Offen" });
      const done = await create({ title: "Erledigt", status: "done" });
      await create({ title: "Geplant", keywords: ["k"] });

      const read = async () => {
        const notes = await callEndpoint<{ annotations: { id: string }[] }>(
          handlers.notes,
          { params: { cuid: "measure-pa" } },
        );
        const timeline = await callEndpoint<{
          annotations: { id: string }[];
          summary: { total: number };
        }>(handlers.timeline, { params: { cuid: "measure-pa" } });
        return {
          notes: notes.annotations.map((a) => a.id).sort(),
          timeline: timeline.annotations.map((a) => a.id).sort(),
          total: timeline.summary.total,
        };
      };

      expect(await read()).toEqual({
        notes: [done.measure.id, "note"].sort(),
        timeline: [done.measure.id, "note"].sort(),
        total: 2,
      });

      /* Done makes it a note; open again takes it away. */
      await patch(open.measure.id, { status: "done" });
      expect((await read()).total).toBe(3);
      expect((await read()).notes).toContain(open.measure.id);
      await patch(open.measure.id, { status: "in_progress" });
      expect((await read()).notes).not.toContain(open.measure.id);
      expect((await read()).total).toBe(2);
    }));
});
