// This test freezes
// server/api/projects/[cuid]/tracked-keywords/index.get.ts's current response
// contract exactly as it behaves today, bugs included. Sub-project 4 moves
// this endpoint's queries onto the service layer; this snapshot is the gate
// that move must reproduce byte-for-byte.

import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
  FIXED_NOW,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

// Fixtures are stamped at FIXED_NOW, but the lookback windows read the wall
// clock — without a frozen Date this test rots once FIXED_NOW ages out.
beforeEach(() => {
  vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration(
  "GET /api/projects/:cuid/tracked-keywords characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/tracked-keywords/index.get").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/tracked-keywords/index.get")
      ).default;
    });

    it("matches the committed response contract", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "listkw-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-listkw",
          rootUrl: "https://listkw.example.com",
        });

        const unit = await makeSerpKeyword({
          keyword: "alpha keyword",
          normalizedKeyword: "alpha keyword",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "alpha keyword",
          normalizedKeyword: "alpha keyword",
        });
        await makeSerpRanking({
          serpKeywordId: unit.id,
          date: "2026-07-14",
          items: [
            {
              rank: 4,
              url: "https://listkw.example.com/alpha",
              domain: "listkw.example.com",
              title: "Alpha",
            },
          ],
        });
        await makeSerpRanking({
          serpKeywordId: unit.id,
          date: "2026-07-15",
          items: [
            {
              rank: 2,
              url: "https://listkw.example.com/alpha",
              domain: "listkw.example.com",
              title: "Alpha",
            },
          ],
        });

        await mockSession(owner.id);
        const result = await callEndpoint<{
          keywords: Array<Record<string, unknown>>;
        }>(handler, { params: { cuid: project.cuid } });

        expect(result.keywords).toHaveLength(1);
        expect(result.keywords[0]).toMatchObject({
          id: tracked.cuid,
          keyword: "alpha keyword",
          position: 2,
          change: 2,
        });

        expect(result).toMatchSnapshot();
      });
    });

    it("dates only keywords added after the project's first tracking day", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "listkw-owner-added" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-listkw-added",
        });
        for (const [keyword, createdAt] of [
          ["first day", "2026-06-01T08:00:00Z"],
          ["same day", "2026-06-01T20:00:00Z"],
          ["later", "2026-07-10T09:00:00Z"],
        ] as const) {
          const unit = await makeSerpKeyword({
            keyword,
            normalizedKeyword: keyword,
          });
          await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: unit.id,
            keyword,
            normalizedKeyword: keyword,
            createdAt: new Date(createdAt),
          });
        }

        await mockSession(owner.id);
        const result = await callEndpoint<{
          keywords: Array<{ keyword: string; addedOn: string | null }>;
        }>(handler, { params: { cuid: project.cuid } });

        expect(
          Object.fromEntries(
            result.keywords.map((k) => [k.keyword, k.addedOn]),
          ),
        ).toEqual({
          "first day": null,
          "same day": null,
          later: "2026-07-10",
        });
      });
    });

    it("returns 404 for a project owned by a different user", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "listkw-owner-2" });
        const other = await makeUser({ id: "listkw-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-listkw-guarded",
        });

        await mockSession(other.id);

        await expect(
          callEndpoint(handler, { params: { cuid: project.cuid } }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
