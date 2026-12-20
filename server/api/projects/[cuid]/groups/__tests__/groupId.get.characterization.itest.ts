// This test freezes server/api/projects/[cuid]/groups/[groupId].get.ts's
// current response contract exactly as it behaves today, bugs included.
//
// This endpoint was ALREADY rewired onto the groups service in commit
// 35cdbee ("refactor(api): serve GET /groups/[groupId] from the groups
// service") without a characterization snapshot — Tasks 1-2 only froze the
// mutation endpoints. This test closes that gap two ways:
//   1. it freezes today's (post-rewire) response contract going forward, and
//   2. per the sub-project 4 gap report, it was also run unmodified against
//      the pre-rewire implementation (git show 35cdbee~1:...) to confirm the
//      rewire changed nothing observable. See task-4-gap-report.md for that
//      A/B comparison; the snapshot below is the post-rewire (current HEAD)
//      contract.

import { beforeAll, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  FIXED_NOW,
  makeDailyQuery,
  makeGscProperty,
  makeKeywordGroup,
  makeKeywordGroupRule,
  makeKeywordQuery,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type { KeywordGroupDetailResponse } from "~~/shared/types/keyword-groups";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

// rules[].id and ruleTree[].id are derived from auto-generated row cuids
// (keyword_group_rules.cuid), which are random on every insert — not stable
// across test runs — so they must be redacted before snapshotting, same as
// the top-level group.id. Nested rule-group ids are redacted too.
function redactRuleIds(nodes: readonly Record<string, unknown>[]): unknown[] {
  return nodes.map((node) => {
    const {
      id: _id,
      rules,
      ...rest
    } = node as {
      id: unknown;
      rules?: Record<string, unknown>[];
    };
    return {
      ...rest,
      ...(rules ? { rules: redactRuleIds(rules) } : {}),
      id: "<generated-id>",
    };
  });
}

describeIntegration(
  "GET /api/projects/:cuid/groups/:groupId characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/groups/[groupId].get").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/groups/[groupId].get")
      ).default;
    });

    it("matches the committed response contract", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "ggdet-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "ggdet-project",
            rootUrl: "https://ggdet.example.com",
          });
          const property = await makeGscProperty({
            projectId: project.id,
            userId: owner.id,
          });

          const group = await makeKeywordGroup({
            projectId: project.id,
            name: "Footwear",
            cuid: "ggdet-group",
          });
          await makeKeywordGroupRule({
            groupId: group.id,
            mode: "contains",
            term: "shoe",
            normalizedTerm: "shoe",
          });

          // Member: rule-matches "shoe".
          const member = await makeKeywordQuery({
            projectId: project.id,
            cuid: "ggdet-query-member",
            query: "running shoes",
            normalizedQuery: "running shoes",
          });
          await makeDailyQuery({
            propertyId: property.id,
            date: "2026-07-14",
            query: "running shoes",
            clicks: 5,
            impressions: 50,
          });

          // Non-member: no "shoe" match — must be excluded from `members`.
          await makeKeywordQuery({
            projectId: project.id,
            cuid: "ggdet-query-nonmember",
            query: "random term",
            normalizedQuery: "random term",
          });

          await mockSession(owner.id);
          const result = await callEndpoint<KeywordGroupDetailResponse>(
            handler,
            { params: { cuid: project.cuid, groupId: group.cuid } },
          );

          expect(result.group?.id).toBe(group.cuid);
          expect(result.members).toHaveLength(1);
          expect(result.members[0]!.id).toBe(member.cuid);
          expect(result.members[0]!.clicks).toBe(5);

          const normalized = {
            ...result,
            group: result.group && {
              ...result.group,
              id: "<generated-cuid>",
              rules: redactRuleIds(
                result.group.rules as unknown as Record<string, unknown>[],
              ),
              ruleTree: redactRuleIds(
                result.group.ruleTree as unknown as Record<string, unknown>[],
              ),
            },
          };
          expect(normalized).toMatchSnapshot();
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("returns 404 for a group cuid that does not exist on this project", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "ggdet-owner-2" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "ggdet-project-missing",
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
        const owner = await makeUser({ id: "ggdet-owner-3" });
        const other = await makeUser({ id: "ggdet-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "ggdet-project-guarded",
        });
        const group = await makeKeywordGroup({
          projectId: project.id,
          name: "Guarded Group",
          cuid: "ggdet-group-guarded",
        });

        // Non-vacuous: requireProjectAccessForEvent's/requireProjectAccess's ownership
        // filter, dropped, would resolve the owner's project (and its group)
        // for this intruder.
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
