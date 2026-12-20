// This test freezes
// server/api/projects/[cuid]/tracked-keyword-groups/index.get.ts's current
// response contract exactly as it behaves today, bugs included. Sub-project 4
// moves this endpoint's queries onto the service layer; this snapshot is the
// gate that move must reproduce byte-for-byte.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeTrackedKeywordGroup,
  makeTrackedKeywordGroupRule,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration(
  "GET /api/projects/:cuid/tracked-keyword-groups characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/tracked-keyword-groups/index.get").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/tracked-keyword-groups/index.get")
      ).default;
    });

    it("matches the committed response contract", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "groups-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "char-project-groups",
            rootUrl: "https://groups.example.com",
          });

          const brand = await makeTrackedKeywordGroup({
            projectId: project.id,
            name: "Brand",
            createdAt: new Date("2026-07-01T00:00:00.000Z"),
          });
          const generic = await makeTrackedKeywordGroup({
            projectId: project.id,
            name: "Generic",
            createdAt: new Date("2026-07-02T00:00:00.000Z"),
          });
          await makeTrackedKeywordGroupRule({
            groupId: generic.id,
            mode: "contains",
            term: "shoe",
            normalizedTerm: "shoe",
          });

          // k1: manually pinned to Brand, regardless of any rule text.
          const unit1 = await makeSerpKeyword({
            keyword: "nike shoes",
            normalizedKeyword: "nike shoes",
          });
          await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: unit1.id,
            keyword: "nike shoes",
            normalizedKeyword: "nike shoes",
            groupId: brand.id,
          });
          await makeSerpRanking({
            serpKeywordId: unit1.id,
            date: "2026-07-14",
            items: [
              {
                rank: 5,
                url: "https://groups.example.com/nike",
                domain: "groups.example.com",
                title: "Nike",
              },
            ],
          });
          await makeSerpRanking({
            serpKeywordId: unit1.id,
            date: "2026-07-15",
            items: [
              {
                rank: 2,
                url: "https://groups.example.com/nike",
                domain: "groups.example.com",
                title: "Nike",
              },
            ],
          });

          // k2: unpinned, rule-matches Generic ("shoe" contains).
          const unit2 = await makeSerpKeyword({
            keyword: "running shoes",
            normalizedKeyword: "running shoes",
          });
          await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: unit2.id,
            keyword: "running shoes",
            normalizedKeyword: "running shoes",
          });
          await makeSerpRanking({
            serpKeywordId: unit2.id,
            date: "2026-07-15",
            items: [
              {
                rank: 10,
                url: "https://groups.example.com/running",
                domain: "groups.example.com",
                title: "Running",
              },
            ],
          });

          // k3: unpinned, matches no rule -> ungrouped, excluded from both
          // groups' keywordCount.
          const unit3 = await makeSerpKeyword({
            keyword: "random term",
            normalizedKeyword: "random term",
          });
          await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: unit3.id,
            keyword: "random term",
            normalizedKeyword: "random term",
          });

          await mockSession(owner.id);
          const result = await callEndpoint<{
            groups: Array<Record<string, unknown>>;
          }>(handler, { params: { cuid: project.cuid } });

          const sorted = [...result.groups].sort((a, b) =>
            String(a.name).localeCompare(String(b.name)),
          );

          // Hand-check: Brand has one member (k1) with position=2, change=3
          // (previous 5 - current 2) -> avgPosition=2, change=3. Generic has
          // one member (k2) with position=10, change=null (only one
          // measurement) -> avgPosition=10, change=null.
          expect(sorted.find((g) => g.name === "Brand")).toMatchObject({
            keywordCount: 1,
            avgPosition: 2,
            change: 3,
          });
          expect(sorted.find((g) => g.name === "Generic")).toMatchObject({
            keywordCount: 1,
            avgPosition: 10,
            change: null,
          });

          expect({ groups: sorted }).toMatchSnapshot();
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("returns 404 for a project owned by a different user", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "groups-owner-2" });
        const other = await makeUser({ id: "groups-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-groups-guarded",
        });

        // Non-vacuous: requireProjectAccessForEvent's ownership filter, dropped, would
        // resolve the owner's project for this intruder session.
        await mockSession(other.id);

        await expect(
          callEndpoint(handler, { params: { cuid: project.cuid } }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
