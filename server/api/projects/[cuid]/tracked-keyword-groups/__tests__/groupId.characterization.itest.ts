// This test freezes
// server/api/projects/[cuid]/tracked-keyword-groups/[groupId].get.ts's
// current response contract exactly as it behaves today, bugs included.
// Sub-project 4 moves this endpoint's queries onto the service layer; this
// snapshot is the gate that move must reproduce byte-for-byte.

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
  "GET /api/projects/:cuid/tracked-keyword-groups/:groupId characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/tracked-keyword-groups/[groupId].get").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/tracked-keyword-groups/[groupId].get")
      ).default;
    });

    it("matches the committed response contract", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "group-detail-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "char-project-group-detail",
            rootUrl: "https://group-detail.example.com",
          });

          const generic = await makeTrackedKeywordGroup({
            projectId: project.id,
            name: "Generic",
          });
          await makeTrackedKeywordGroupRule({
            groupId: generic.id,
            mode: "contains",
            term: "shoe",
            normalizedTerm: "shoe",
          });

          // Member: rule-matches "shoe".
          const memberUnit = await makeSerpKeyword({
            keyword: "running shoes",
            normalizedKeyword: "running shoes",
          });
          const member = await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: memberUnit.id,
            keyword: "running shoes",
            normalizedKeyword: "running shoes",
          });
          await makeSerpRanking({
            serpKeywordId: memberUnit.id,
            date: "2026-07-15",
            items: [
              {
                rank: 10,
                url: "https://group-detail.example.com/running",
                domain: "group-detail.example.com",
                title: "Running",
              },
            ],
          });

          // Non-member: no "shoe" match — must be excluded from `keywords`.
          const nonMemberUnit = await makeSerpKeyword({
            keyword: "random term",
            normalizedKeyword: "random term",
          });
          await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: nonMemberUnit.id,
            keyword: "random term",
            normalizedKeyword: "random term",
          });

          await mockSession(owner.id);
          const result = await callEndpoint<{
            id: string;
            name: string;
            keywords: Array<{ id: string }>;
          }>(handler, {
            params: { cuid: project.cuid, groupId: generic.cuid },
          });

          expect(result.id).toBe(generic.cuid);
          expect(result.name).toBe("Generic");
          expect(result.keywords).toHaveLength(1);
          expect(result.keywords[0]!.id).toBe(member.cuid);

          expect(result).toMatchSnapshot();
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("returns 404 for a group cuid that does not exist on this project", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "group-detail-owner-2" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-group-detail-missing",
        });

        await mockSession(owner.id);

        await expect(
          callEndpoint(handler, {
            params: { cuid: project.cuid, groupId: "does-not-exist" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("returns 404 for a project owned by a different user", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "group-detail-owner-3" });
        const other = await makeUser({ id: "group-detail-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "char-project-group-detail-guarded",
        });
        const group = await makeTrackedKeywordGroup({
          projectId: project.id,
          name: "Guarded Group",
        });

        // Non-vacuous: requireProjectAccessForEvent's ownership filter, dropped, would
        // resolve the owner's project (and its group) for this intruder.
        await mockSession(other.id);

        await expect(
          callEndpoint(handler, {
            params: { cuid: project.cuid, groupId: group.cuid },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
