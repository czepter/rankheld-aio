// This test freezes server/api/admin/dataforseo/tracked-keywords.get.ts's
// current response contract exactly as it behaves today. Sub-project 5
// moves this endpoint's query onto the service layer; this snapshot is the
// gate that move must reproduce byte-for-byte.

import { beforeAll, expect, it, vi } from "vitest";

import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function mockAdminSession(isAdmin: boolean) {
  const { auth } = (await import("#server/utils/auth")) as {
    auth: { api: { getSession: (...args: unknown[]) => unknown } };
  };
  (
    auth.api.getSession as unknown as {
      mockResolvedValue: (value: unknown) => void;
    }
  ).mockResolvedValue({
    session: { id: "admin-session" },
    user: { id: "admin-user", role: isAdmin ? "admin" : "member" },
  });
}

describeIntegration(
  "GET /api/admin/dataforseo/tracked-keywords characterization",
  () => {
    let handler: typeof import("#server/api/admin/dataforseo/tracked-keywords.get").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/admin/dataforseo/tracked-keywords.get")
      ).default;
    });

    it("returns tracked keywords joined with their project's rootUrl for a serpKeywordId", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "admin-list-owner" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "admin-list-project",
          rootUrl: "https://example.com",
        });
        const unit = await makeSerpKeyword({
          keyword: "buy shoes",
          normalizedKeyword: "buy shoes",
        });
        const tracked = await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "buy shoes",
          normalizedKeyword: "buy shoes",
          active: true,
        });
        // A tracked keyword on a different unit — must be excluded by the
        // serpKeywordId filter (non-vacuous: proves the WHERE clause runs).
        const otherUnit = await makeSerpKeyword({
          keyword: "sell shoes",
          normalizedKeyword: "sell shoes",
        });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: otherUnit.id,
          keyword: "sell shoes",
          normalizedKeyword: "sell shoes",
        });

        await mockAdminSession(true);
        const result = await callEndpoint<{
          trackedKeywords: Array<{
            id: number;
            cuid: string;
            projectId: number;
            projectName: string;
            keyword: string;
            active: boolean;
          }>;
        }>(handler, { query: { serpKeywordId: String(unit.id) } });

        expect(result.trackedKeywords).toEqual([
          {
            id: tracked.id,
            cuid: tracked.cuid,
            projectId: project.id,
            projectName: "https://example.com",
            keyword: "buy shoes",
            active: true,
          },
        ]);
      });
    });

    it("400s when serpKeywordId is missing", async () => {
      await withCleanDb(async () => {
        await mockAdminSession(true);
        await expect(
          callEndpoint(handler, { query: {} }),
        ).rejects.toMatchObject({
          statusCode: 400,
        });
      });
    });

    it("400s when serpKeywordId is not a finite number", async () => {
      await withCleanDb(async () => {
        await mockAdminSession(true);
        await expect(
          callEndpoint(handler, { query: { serpKeywordId: "abc" } }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("403s a non-admin session before touching the database", async () => {
      await withCleanDb(async () => {
        await mockAdminSession(false);
        await expect(
          callEndpoint(handler, { query: { serpKeywordId: "1" } }),
        ).rejects.toMatchObject({ statusCode: 403 });
      });
    });
  },
);
