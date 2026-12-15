import { expect, it } from "vitest";

import { updateAnnotationForUser } from "#server/services/annotations/mcp";
import { makeAnnotation, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const NOW = new Date("2026-12-15T23:30:00.000Z");

async function seed() {
  const user = await makeUser();
  const project = await makeProject({ userId: user.id });
  const update = (
    cuid: string,
    input: { date?: string; status?: string; kind?: string },
  ) =>
    updateAnnotationForUser({
      userId: user.id,
      clientId: "client",
      annotationCuid: cuid,
      projectCuid: project.cuid,
      now: NOW,
      ...input,
    });
  const make = (
    cuid: string,
    extra: Partial<Parameters<typeof makeAnnotation>[0]>,
  ) =>
    makeAnnotation({
      projectId: project.id,
      userId: user.id,
      cuid,
      date: "2026-12-01",
      kind: "measure",
      status: "planned",
      ...extra,
    });
  return { user, project, update, make };
}

describeIntegration(
  "rankheld_update_annotation: a measure becoming done",
  () => {
    it("dates it today (UTC) when no date is given", () =>
      withCleanDb(async () => {
        const { update, make } = await seed();
        await make("planned", {});
        await make("no-status", { status: null });
        await make("suggested", { status: "suggested" });

        for (const cuid of ["planned", "no-status", "suggested"]) {
          const result = await update(cuid, { status: "done" });
          expect(result, cuid).toMatchObject({
            status: "done",
            date: "2026-12-15",
          });
        }
      }));

    it("keeps a date the caller gives", () =>
      withCleanDb(async () => {
        const { update, make } = await seed();
        await make("planned", {});

        expect(
          await update("planned", { status: "done", date: "2026-12-10" }),
        ).toMatchObject({ status: "done", date: "2026-12-10" });
      }));

    it("leaves the date of a measure that is already done", () =>
      withCleanDb(async () => {
        const { update, make } = await seed();
        await make("done", { status: "done", date: "2026-12-03" });

        expect(await update("done", { status: "done" })).toMatchObject({
          date: "2026-12-03",
        });
      }));

    it("changes no date for other statuses or other kinds of note", () =>
      withCleanDb(async () => {
        const { update, make } = await seed();
        await make("planned", {});
        await make("note", { kind: "note", status: null });
        await make("incident", { kind: "incident", status: "planned" });

        expect(
          await update("planned", { status: "in_progress" }),
        ).toMatchObject({
          date: "2026-12-01",
        });
        expect(await update("note", { status: "done" })).toMatchObject({
          date: "2026-12-01",
        });
        expect(await update("incident", { status: "done" })).toMatchObject({
          date: "2026-12-01",
        });
      }));

    it("dates a note that becomes a measure and done in one call", () =>
      withCleanDb(async () => {
        const { update, make } = await seed();
        await make("note", { kind: "note", status: null });

        expect(
          await update("note", { kind: "measure", status: "done" }),
        ).toMatchObject({ kind: "measure", date: "2026-12-15" });
      }));

    it("finds nothing for an unknown annotation", () =>
      withCleanDb(async () => {
        const { update } = await seed();
        expect(await update("unknown", { status: "done" })).toBeNull();
      }));
  },
);
