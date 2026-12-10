// This test freezes
// server/api/projects/[cuid]/tracked-keywords/index.post.ts's current
// response contract and persisted-row shape exactly as it behaves today, bugs
// included. Sub-project 4 moves this endpoint's queries onto the service
// layer; this snapshot is the gate that move must reproduce byte-for-byte.
//
// The first-measurement enqueues are mocked out: they talk to Redis via
// BullMQ, are best-effort (failures are swallowed by the util itself), and
// are not part of this endpoint's persisted/response contract.

import { eq } from "drizzle-orm";
import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { trackedKeywords } from "#server/db/schema.postgres";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type { CreateTrackedKeywordsResponse } from "~~/shared/types/serp-rankings";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));
vi.mock("#server/services/recommendations/enqueue", () => ({
  enqueueProjectRecommendations: vi.fn(),
  enqueueAllProjectRecommendations: vi.fn(),
}));
vi.mock("#server/utils/serp-enqueue", () => ({
  enqueueSerpFirstMeasurement: vi.fn(),
}));
vi.mock("#server/utils/serp-volume-enqueue", () => ({
  enqueueVolumeFirstMeasurement: vi.fn(),
}));

async function loadPersistedTrackedKeywords(projectId: number) {
  return db
    .select()
    .from(trackedKeywords)
    .where(eq(trackedKeywords.projectId, projectId));
}

describeIntegration(
  "POST /api/projects/:cuid/tracked-keywords characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/tracked-keywords/index.post").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/tracked-keywords/index.post")
      ).default;
    });

    it("creates tracked keywords from a newline-separated blob and returns the created/skipped counts plus dtos", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "postkw-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-postkw",
          rootUrl: "https://postkw.example.com",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<CreateTrackedKeywordsResponse>(
          handler,
          {
            method: "POST",
            params: { cuid: project.cuid },
            body: { keywords: "alpha keyword\nbeta keyword" },
          },
        );

        expect(result.created).toBe(2);
        expect(result.skipped).toBe(0);
        expect(result.keywords).toHaveLength(2);

        const normalized = {
          ...result,
          keywords: result.keywords
            .map((k) => ({ ...k, id: "<generated-cuid>" }))
            .sort((a, b) => String(a.keyword).localeCompare(String(b.keyword))),
        };
        expect(normalized).toMatchSnapshot();

        const persisted = await loadPersistedTrackedKeywords(project.id);
        expect(persisted).toHaveLength(2);
      });
    });

    it("rejects an empty keyword list with 400 and persists nothing", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "postkw-empty-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-postkw-empty",
        });

        await mockSession(owner.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { keywords: "   " },
          }),
        ).rejects.toMatchObject({ statusCode: 400 });

        const persisted = await loadPersistedTrackedKeywords(project.id);
        expect(persisted).toHaveLength(0);
      });
    });

    it("refuses a project owned by someone else with 404 even with an invalid body, and persists nothing", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "postkw-404-owner" });
        const intruder = await makeUser({ id: "postkw-404-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-postkw-404",
        });

        // Non-vacuous combination check: an invalid (empty) body against an
        // unowned project must still 404 (ownership before body validation),
        // not 400.
        await mockSession(intruder.id);
        await expect(
          callEndpoint(handler, {
            method: "POST",
            params: { cuid: project.cuid },
            body: { keywords: "" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });

        const persisted = await loadPersistedTrackedKeywords(project.id);
        expect(persisted).toHaveLength(0);
      });
    });
  },
);
