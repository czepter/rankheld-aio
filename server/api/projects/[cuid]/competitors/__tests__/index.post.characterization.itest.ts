// This test freezes server/api/projects/[cuid]/competitors/index.post.ts's
// current response contract and persisted-row shape exactly as it behaves
// today, bugs included. Sub-project 4 moves this endpoint's queries onto the
// service layer; this snapshot is the gate that move must reproduce
// byte-for-byte.
//
// Transactional shape: a single INSERT statement — nothing to wrap.

import { and, eq } from "drizzle-orm";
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

async function loadPersistedCompetitor(projectId: number, domain: string) {
  const [row] = await db
    .select()
    .from(trackedCompetitors)
    .where(
      and(
        eq(trackedCompetitors.projectId, projectId),
        eq(trackedCompetitors.domain, domain),
      ),
    )
    .limit(1);
  return row ?? null;
}

describeIntegration(
  "POST /api/projects/[cuid]/competitors characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/competitors/index.post").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/competitors/index.post")
      ).default;
    });

    it("normalizes the domain (strips protocol/www) before persisting, with a label", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "cpost-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "cpost-project",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{
          competitor: { id: string; domain: string; label: string | null };
        }>(handler, {
          method: "POST",
          params: { cuid: project.cuid },
          body: { domain: "https://www.Rival.com/path", label: "Rival Co" },
        });

        const normalized = {
          competitor: { ...result.competitor, id: "<generated-cuid>" },
        };
        expect(normalized).toMatchSnapshot();
        expect(result.competitor.domain).toBe("rival.com");
        expect(result.competitor.label).toBe("Rival Co");

        const persisted = await loadPersistedCompetitor(
          project.id,
          "rival.com",
        );
        expect(persisted).not.toBeNull();
        expect(persisted!.projectId).toBe(project.id);
        expect(persisted!.label).toBe("Rival Co");
      });
    });

    it("defaults label to null when omitted", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "cpost-nolabel-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "cpost-nolabel-project",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{
          competitor: { domain: string; label: string | null };
        }>(handler, {
          method: "POST",
          params: { cuid: project.cuid },
          body: { domain: "absent.com" },
        });

        expect(result.competitor.label).toBeNull();

        const persisted = await loadPersistedCompetitor(
          project.id,
          "absent.com",
        );
        expect(persisted!.label).toBeNull();
      });
    });

    it("rejects a blank domain with 400 and persists nothing", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "cpost-blank-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "cpost-blank-project",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { domain: "   " },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });

        const rows = await db
          .select()
          .from(trackedCompetitors)
          .where(eq(trackedCompetitors.projectId, project.id));
        expect(rows).toHaveLength(0);
      });
    });

    // Carried product finding (not fixed here): the endpoint's catch checks
    // `(error as {code?}).code === "23505"` to turn a duplicate domain into a
    // 409. Under this drizzle-orm version, insert failures are wrapped in a
    // DrizzleQueryError whose OWN `.code` is undefined — the real Postgres
    // `23505` lives on `error.cause.code`. So this branch is dead: a
    // duplicate domain throws the raw DrizzleQueryError uncaught instead of
    // a 409. Same defect as tracked-keyword-groups' index.post/[groupId].patch.
    it("on a duplicate domain, throws the raw (unhandled) insert error instead of a 409", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "cpost-dupe-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "cpost-dupe-project",
        });
        await makeTrackedCompetitor({
          projectId: project.id,
          domain: "rival.com",
        });

        await mockSession(owner.id);
        let caught: unknown;
        try {
          await callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { domain: "rival.com" },
          });
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(Error);
        expect((caught as { statusCode?: number }).statusCode).toBeUndefined();
        expect((caught as { cause?: { code?: string } }).cause?.code).toBe(
          "23505",
        );

        const rows = await db
          .select()
          .from(trackedCompetitors)
          .where(eq(trackedCompetitors.projectId, project.id));
        expect(rows).toHaveLength(1);
      });
    });

    it("refuses a project owned by someone else with 404", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "cpost-404-owner" });
        const intruder = await makeUser({ id: "cpost-404-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "cpost-404-project",
        });

        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { domain: "rival.com" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
