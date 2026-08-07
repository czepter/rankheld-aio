// This test freezes
// server/api/projects/[cuid]/competitors/suggestions/[domain]/decline.post.ts's
// current response contract and persisted-row shape exactly as it behaves
// today, bugs included. Sub-project 4 moves this endpoint's queries onto the
// service layer; this snapshot is the gate that move must reproduce
// byte-for-byte.
//
// Transactional shape: a single INSERT ... ON CONFLICT DO NOTHING — nothing
// to wrap, and idempotent by construction (unlike competitors/index.post and
// tracked-keyword-groups, which throw on a duplicate).

import { eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { trackedCompetitorDeclines } from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeProject,
  makeTrackedCompetitorDecline,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function loadPersistedDeclines(projectId: number) {
  return db
    .select()
    .from(trackedCompetitorDeclines)
    .where(eq(trackedCompetitorDeclines.projectId, projectId));
}

describeIntegration(
  "POST /api/projects/[cuid]/competitors/suggestions/[domain]/decline characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/competitors/suggestions/[domain]/decline.post").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/competitors/suggestions/[domain]/decline.post")
      ).default;
    });

    it("persists a decline row for the (url-decoded) domain and returns {ok: true}", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "cdecl-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "cdecl-project",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{ ok: boolean }>(handler, {
          method: "POST",
          params: {
            cuid: project.cuid,
            domain: encodeURIComponent("rival.com"),
          },
        });

        expect(result).toEqual({ ok: true });

        const declines = await loadPersistedDeclines(project.id);
        expect(declines).toHaveLength(1);
        expect(declines[0]).toMatchObject({
          projectId: project.id,
          domain: "rival.com",
        });
      });
    });

    it("is idempotent: declining an already-declined domain again is a no-op, not an error", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "cdecl-idem-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "cdecl-idem-project",
        });
        const existing = await makeTrackedCompetitorDecline({
          projectId: project.id,
          domain: "rival.com",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{ ok: boolean }>(handler, {
          method: "POST",
          params: { cuid: project.cuid, domain: "rival.com" },
        });

        expect(result).toEqual({ ok: true });

        const declines = await loadPersistedDeclines(project.id);
        expect(declines).toHaveLength(1);
        // ON CONFLICT DO NOTHING — the original row (and its id) survives
        // untouched rather than being replaced.
        expect(declines[0]!.id).toBe(existing.id);
      });
    });

    it("refuses a project owned by someone else with 404 and persists nothing", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "cdecl-404-owner" });
        const intruder = await makeUser({ id: "cdecl-404-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "cdecl-404-project",
        });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid, domain: "rival.com" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });

        const declines = await loadPersistedDeclines(project.id);
        expect(declines).toHaveLength(0);
      });
    });
  },
);
