import { eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { performanceAnnotations } from "#server/db/schema.postgres";
import { shiftIsoDate } from "#server/services/annotations/window";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeAnnotation,
  makeDaily,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

type Handler =
  typeof import("#server/api/projects/[cuid]/annotations.get").default;

type Note = { id: string; note: string; kind: string };

/** Two users with one project and one note each. */
async function twoUsers() {
  const a = await makeUser({ id: "annaccess-a" });
  const b = await makeUser({ id: "annaccess-b" });
  const projectA = await makeProject({
    userId: a.id,
    cuid: "annaccess-project-a",
  });
  const projectB = await makeProject({
    userId: b.id,
    cuid: "annaccess-project-b",
  });
  await makeAnnotation({
    projectId: projectA.id,
    userId: a.id,
    cuid: "annaccess-note-a",
    date: "2026-06-20",
    note: "Note of A",
    kind: "measure",
    /* An open measure is not a note; only a done one is listed. */
    status: "done",
  });
  await makeAnnotation({
    projectId: projectB.id,
    userId: b.id,
    cuid: "annaccess-note-b",
    date: "2026-06-20",
    note: "Note of B",
    kind: "incident",
  });
  return { a, b, projectA, projectB };
}

const notesInDatabase = () =>
  db
    .select({
      cuid: performanceAnnotations.cuid,
      note: performanceAnnotations.note,
      date: performanceAnnotations.date,
      kind: performanceAnnotations.kind,
    })
    .from(performanceAnnotations)
    .orderBy(performanceAnnotations.cuid);

const body = {
  date: "2026-07-01",
  note: "Written through the endpoint",
  keywords: [],
  pages: [],
};

describeIntegration("annotation endpoints: access and note type", () => {
  let list: Handler;
  let timeline: Handler;
  let create: Handler;
  let update: Handler;

  beforeAll(async () => {
    list = (await import("#server/api/projects/[cuid]/annotations.get"))
      .default;
    timeline = (
      await import("#server/api/projects/[cuid]/annotations/timeline.get")
    ).default as unknown as Handler;
    create = (await import("#server/api/projects/[cuid]/annotations.post"))
      .default as unknown as Handler;
    update = (
      await import("#server/api/projects/[cuid]/annotations/[annotationCuid].put")
    ).default as unknown as Handler;
  });

  const calls = (cuid: string) =>
    [
      ["list", () => callEndpoint(list, { params: { cuid } })],
      ["timeline", () => callEndpoint(timeline, { params: { cuid } })],
      [
        "create",
        () => callEndpoint(create, { method: "POST", params: { cuid }, body }),
      ],
      [
        "update",
        () =>
          callEndpoint(update, {
            method: "PUT",
            params: { cuid, annotationCuid: "annaccess-note-a" },
            body,
          }),
      ],
    ] as const;

  it("answers 401 without a session", async () => {
    await withCleanDb(async () => {
      await twoUsers();
      await mockSession(null);
      for (const [name, call] of calls("annaccess-project-a")) {
        await expect(call(), name).rejects.toMatchObject({ statusCode: 401 });
      }
    });
  });

  it("answers 404 for a foreign and an unknown project and writes nothing", async () => {
    await withCleanDb(async () => {
      const { b } = await twoUsers();
      const before = await notesInDatabase();
      await mockSession(b.id);
      for (const cuid of ["annaccess-project-a", "annaccess-unknown"]) {
        for (const [name, call] of calls(cuid)) {
          await expect(call(), `${name} ${cuid}`).rejects.toMatchObject({
            statusCode: 404,
          });
        }
      }
      expect(await notesInDatabase()).toEqual(before);
    });
  });

  it("does not update a foreign note through the caller's own project", async () => {
    await withCleanDb(async () => {
      const { b } = await twoUsers();
      const before = await notesInDatabase();
      await mockSession(b.id);
      await expect(
        callEndpoint(update, {
          method: "PUT",
          params: {
            cuid: "annaccess-project-b",
            annotationCuid: "annaccess-note-a",
          },
          body,
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(await notesInDatabase()).toEqual(before);
    });
  });

  it("lists only the project's own notes, with their stored type", async () => {
    await withCleanDb(async () => {
      const { a } = await twoUsers();
      await mockSession(a.id);
      for (const handler of [list, timeline]) {
        const result = (await callEndpoint(handler, {
          params: { cuid: "annaccess-project-a" },
        })) as unknown as { annotations: Note[] };
        expect(
          result.annotations.map(({ id, note, kind }) => ({ id, note, kind })),
        ).toEqual([
          { id: "annaccess-note-a", note: "Note of A", kind: "measure" },
        ]);
      }
    });
  });

  it("keeps the stored type through an update and does not accept it in a body", async () => {
    await withCleanDb(async () => {
      const { a } = await twoUsers();
      await mockSession(a.id);
      const params = {
        cuid: "annaccess-project-a",
        annotationCuid: "annaccess-note-a",
      };

      const result = (await callEndpoint(update, {
        method: "PUT",
        params,
        body,
      })) as unknown as { annotation: Note };
      expect(result.annotation.kind).toBe("measure");

      await expect(
        callEndpoint(update, {
          method: "PUT",
          params,
          body: { ...body, kind: "note" },
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        callEndpoint(create, {
          method: "POST",
          params: { cuid: "annaccess-project-a" },
          body: { ...body, kind: "measure" },
        }),
      ).rejects.toMatchObject({ statusCode: 400 });

      const [row] = await db
        .select({ kind: performanceAnnotations.kind })
        .from(performanceAnnotations)
        .where(eq(performanceAnnotations.cuid, "annaccess-note-a"));
      expect(row!.kind).toBe("measure");
    });
  });

  it("keeps a page url with a comma whole when a measure is edited, and splits a note's", async () => {
    await withCleanDb(async () => {
      const { a, projectA } = await twoUsers();
      await makeAnnotation({
        projectId: projectA.id,
        userId: a.id,
        cuid: "annaccess-plain",
        date: "2026-06-20",
      });
      await mockSession(a.id);
      const url = "https://a.example/suche?farben=rot,blau";
      const send = async (annotationCuid: string) =>
        (await callEndpoint(update, {
          method: "PUT",
          params: { cuid: "annaccess-project-a", annotationCuid },
          body: { ...body, pages: [url] },
        })) as unknown as { annotation: { pages: string[] } };

      expect((await send("annaccess-note-a")).annotation.pages).toEqual([url]);
      expect((await send("annaccess-plain")).annotation.pages).toEqual([
        "https://a.example/suche?farben=rot",
        "blau",
      ]);
    });
  });

  it("sums only the own property's clicks around a note", async () => {
    /* The timeline reads up to "today". */
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
    try {
      await withCleanDb(async () => {
        const { a, b, projectA, projectB } = await twoUsers();
        const propertyA = await makeGscProperty({
          projectId: projectA.id,
          userId: a.id,
        });
        const propertyB = await makeGscProperty({
          projectId: projectB.id,
          userId: b.id,
        });
        /* Both notes are on 2026-06-20. D+17 makes D+14 final. */
        for (let offset = -14; offset <= 17; offset += 1) {
          const date = shiftIsoDate("2026-06-20", offset);
          await makeDaily({
            propertyId: propertyA.id,
            date,
            clicks: offset < 0 ? 10 : 11,
          });
          await makeDaily({ propertyId: propertyB.id, date, clicks: 1000 });
        }
        const bare = await makeProject({
          userId: a.id,
          cuid: "annaccess-no-property",
        });
        await makeAnnotation({
          projectId: bare.id,
          userId: a.id,
          cuid: "annaccess-note-bare",
          date: "2026-06-20",
        });

        await mockSession(a.id);
        const windowOf = async (cuid: string) => {
          const result = (await callEndpoint(timeline, {
            params: { cuid },
          })) as unknown as {
            annotations: Array<{ clicksWindow: Record<string, unknown> }>;
          };
          return result.annotations[0]!.clicksWindow;
        };

        /* toMatchObject compares numbers strictly, so string sums fail. */
        expect(await windowOf("annaccess-project-a")).toMatchObject({
          status: "complete",
          before: 140,
          after: 154,
          deltaPercent: 10,
          beforeDaysWithData: 14,
          afterDaysWithData: 14,
          afterFinalDays: 14,
        });
        expect(await windowOf("annaccess-no-property")).toMatchObject({
          status: "no-property",
          before: null,
          after: null,
        });
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
