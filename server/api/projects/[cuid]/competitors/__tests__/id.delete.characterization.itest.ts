// This test freezes server/api/projects/[cuid]/competitors/[id].delete.ts's
// current response contract and persisted-row shape exactly as it behaves
// today, bugs included. Sub-project 4 moves this endpoint's queries onto the
// service layer; this snapshot is the gate that move must reproduce
// byte-for-byte.
//
// Transactional shape: a single DELETE statement — nothing to wrap.

import { eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { trackedCompetitors } from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeProject,
  makeTrackedCompetitor,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration(
  "DELETE /api/projects/[cuid]/competitors/[id] characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/competitors/[id].delete").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/competitors/[id].delete")
      ).default;
    });

    it("deletes the competitor row", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "cdel-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "cdel-project",
        });
        const competitor = await makeTrackedCompetitor({
          projectId: project.id,
          domain: "rival.com",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{ ok: boolean }>(handler, {
          method: "DELETE",
          params: { cuid: project.cuid, id: competitor.cuid },
        });

        expect(result).toEqual({ ok: true });

        const [row] = await db
          .select()
          .from(trackedCompetitors)
          .where(eq(trackedCompetitors.id, competitor.id));
        expect(row).toBeUndefined();
      });
    });

    it("returns 404 for an unknown competitor id", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "cdel-404-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "cdel-404-project",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "DELETE",
            params: { cuid: project.cuid, id: "does-not-exist" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("refuses a project owned by someone else with 404 and does not delete the row", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "cdel-owned-owner" });
        const intruder = await makeUser({ id: "cdel-owned-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "cdel-owned-project",
        });
        const competitor = await makeTrackedCompetitor({
          projectId: project.id,
          domain: "rival.com",
        });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "DELETE",
            params: { cuid: project.cuid, id: competitor.cuid },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });

        const [row] = await db
          .select()
          .from(trackedCompetitors)
          .where(eq(trackedCompetitors.id, competitor.id));
        expect(row).not.toBeUndefined();
      });
    });
  },
);
