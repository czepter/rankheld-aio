// This test freezes server/api/projects/[cuid]/groups/index.get.ts's current
// response contract exactly as it behaves today, bugs included. This
// endpoint still imports server/utils/keyword-groups.ts directly (not yet
// rewired onto the service layer), so this snapshot captures pre-rewire
// behavior and is the gate a future rewire must reproduce byte-for-byte.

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
import type { KeywordGroupListResponse } from "~~/shared/types/keyword-groups";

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
    const { id: _id, rules, ...rest } = node as {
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
  "GET /api/projects/:cuid/groups characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/groups/index.get").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/groups/index.get")
      ).default;
    });

    it("matches the committed response contract", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "gidx-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "gidx-project",
          });
          const property = await makeGscProperty({
            projectId: project.id,
            userId: owner.id,
          });

          const footwear = await makeKeywordGroup({
            projectId: project.id,
            name: "Footwear",
            cuid: "gidx-group-footwear",
          });
          await makeKeywordGroupRule({
            groupId: footwear.id,
            mode: "contains",
            term: "shoe",
            normalizedTerm: "shoe",
          });

          const empty = await makeKeywordGroup({
            projectId: project.id,
            name: "Empty",
            cuid: "gidx-group-empty",
          });
          await makeKeywordGroupRule({
            groupId: empty.id,
            mode: "contains",
            term: "zzz-no-match",
            normalizedTerm: "zzz-no-match",
          });

          await makeKeywordQuery({
            projectId: project.id,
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

          await mockSession(owner.id);
          const result = await callEndpoint<KeywordGroupListResponse>(
            handler,
            { params: { cuid: project.cuid } },
          );

          expect(result.groups).toHaveLength(2);
          const footwearSummary = result.groups.find(
            (group) => group.id === footwear.cuid,
          );
          expect(footwearSummary?.matchedQueryCount).toBe(1);
          expect(footwearSummary?.clicks).toBe(5);

          const normalized = {
            groups: result.groups.map((group) => ({
              ...group,
              id:
                group.id === footwear.cuid
                  ? "<footwear-cuid>"
                  : "<empty-cuid>",
              rules: redactRuleIds(
                group.rules as unknown as Record<string, unknown>[],
              ),
              ruleTree: redactRuleIds(
                group.ruleTree as unknown as Record<string, unknown>[],
              ),
            })),
          };
          expect(normalized).toMatchSnapshot();
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("returns an empty list when the project has no groups", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "gidx-owner-2" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "gidx-project-empty",
        });

        await mockSession(owner.id);
        const result = await callEndpoint<KeywordGroupListResponse>(handler, {
          params: { cuid: project.cuid },
        });

        expect(result).toEqual({ groups: [] });
      });
    });

    it("returns 404 for a project owned by a different user", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "gidx-owner-3" });
        const other = await makeUser({ id: "gidx-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "gidx-project-guarded",
        });
        await makeKeywordGroup({
          projectId: project.id,
          name: "Guarded Group",
          cuid: "gidx-group-guarded",
        });

        // Non-vacuous: resolveOwnedProject's ownership filter, dropped, would
        // resolve the owner's project (and its group) for this intruder.
        await mockSession(other.id);

        await expect(
          callEndpoint(handler, { params: { cuid: project.cuid } }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  },
);
