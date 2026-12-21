// This test freezes
// server/api/projects/[cuid]/page-groups/[groupId].get.ts's current response
// contract exactly as it behaves today, bugs included. This endpoint still
// imports server/utils/page-groups.ts / keyword-groups.ts directly (not yet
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
  makeDailyPage,
  makeGscProperty,
  makePage,
  makePageGroup,
  makePageGroupRule,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type { PageGroupDetailResponse } from "~~/shared/types/page-groups";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

// rules[].id and ruleTree[].id are derived from auto-generated row cuids
// (page_group_rules.cuid), which are random on every insert — not stable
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
  "GET /api/projects/:cuid/page-groups/:groupId characterization",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/page-groups/[groupId].get").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/projects/[cuid]/page-groups/[groupId].get")
      ).default;
    });

    it("matches the committed response contract", async () => {
      vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });

      try {
        await withCleanDb(async () => {
          const owner = await makeUser({ id: "pgget-owner" });
          const project = await makeProject({
            userId: owner.id,
            cuid: "pgget-project",
          });
          const property = await makeGscProperty({
            projectId: project.id,
            userId: owner.id,
          });

          const group = await makePageGroup({
            projectId: project.id,
            name: "Footwear",
            cuid: "pgget-group",
          });
          await makePageGroupRule({
            groupId: group.id,
            field: "url",
            mode: "contains",
            term: "/boots/",
            normalizedTerm: "/boots/",
          });

          // Member: matches "/boots/".
          await makePage({
            projectId: project.id,
            cuid: "pgget-page-boots",
            url: "/boots/hiking",
          });
          await makeDailyPage({
            propertyId: property.id,
            date: "2026-07-14",
            pageUrl: "/boots/hiking",
            clicks: 7,
            impressions: 70,
          });

          // Non-member: no "/boots/" match — must be excluded.
          await makePage({
            projectId: project.id,
            cuid: "pgget-page-sandals",
            url: "/sandals/summer",
          });
          await makeDailyPage({
            propertyId: property.id,
            date: "2026-07-14",
            pageUrl: "/sandals/summer",
            clicks: 3,
            impressions: 30,
          });

          await mockSession(owner.id);
          const result = await callEndpoint<PageGroupDetailResponse>(handler, {
            params: { cuid: project.cuid, groupId: group.cuid },
          });

          expect(result.group?.id).toBe(group.cuid);
          expect(result.group?.matchedPageCount).toBe(1);
          expect(result.pages).toHaveLength(1);
          expect(result.pages[0]!.url).toBe("/boots/hiking");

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

    // RE-RECORDED (spec 6.3 finding 6). This case used to be named "returns
    // the empty-group-not-found shape" and pinned a 200 with a zero body and
    // `group: null` — a response that asserts the group exists and has no
    // traffic, which is a real state and not this one. The sibling
    // groups/[groupId].get.ts throws 404 for the identical condition, and PUT
    // and DELETE on this same resource already 404 for an unknown groupId, so
    // the divergence was inside one resource as well as across two. Its
    // snapshot entry is deleted with it.
    //
    // Nothing changes on screen: the detail page fetches through
    // `useAsyncData(..., { default: emptyDetail })`, whose default already
    // carries `group: null`, so a rejected fetch renders the same empty state
    // the 200 produced — which is exactly what the keyword-group page has
    // always done with its 404.
    it("returns 404 for a group cuid that does not exist on this project", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "pgget-owner-2" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "pgget-project-missing",
        });

        await mockSession(owner.id);

        await expect(
          callEndpoint<PageGroupDetailResponse>(handler, {
            params: { cuid: project.cuid, groupId: "does-not-exist" },
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });

    it("returns 404 for a project owned by a different user", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "pgget-owner-3" });
        const other = await makeUser({ id: "pgget-intruder" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "pgget-project-guarded",
        });
        const group = await makePageGroup({
          projectId: project.id,
          name: "Guarded Group",
          cuid: "pgget-group-guarded",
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
