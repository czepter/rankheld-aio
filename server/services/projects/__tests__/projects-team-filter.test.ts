import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { createEvent } from "h3";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";
import {
  listProjectsForUser,
  listProjectsPageForUser,
} from "#server/services/projects/list";
import { rankheldListProjects } from "#server/utils/mcp/tools/projects";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  isTeamsEnabled: vi.fn<() => Promise<boolean>>(),
  findTeamAccessByCuid: vi.fn(),
  listForMember: vi.fn(),
  listForMemberAfterId: vi.fn(),
  findByProjectIds: vi.fn(async () => []),
  countActiveGroupedByProject: vi.fn(async () => []),
  countGroupedByProject: vi.fn(async () => []),
  findLatestSignalsByProjectIds: vi.fn(async () => []),
  listAnalyticsAccess: vi.fn(async () => new Map()),
  ownersWithAiVisibility: vi.fn(async () => new Set()),
  getProjectSyncStatusesForProperties: vi.fn(async () => new Map()),
  getProjectSyncStatuses: vi.fn(async () => new Map()),
  listTeamsForUser: vi.fn(async () => []),
  findNamesByIds: vi.fn(async () => []),
}));

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));
vi.mock("#server/services/teams/gate", () => ({
  isTeamsEnabled: mocks.isTeamsEnabled,
  assertTeamsEnabled: async () => {
    if (!(await mocks.isTeamsEnabled())) {
      throw new ServiceError(404, "Not found");
    }
  },
}));
vi.mock("#server/repositories/team.repo", () => ({
  findAccessByCuid: mocks.findTeamAccessByCuid,
  listForUser: mocks.listTeamsForUser,
}));
vi.mock("#server/repositories/project.repo", () => ({
  listForMember: mocks.listForMember,
  listForMemberAfterId: mocks.listForMemberAfterId,
}));
vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: mocks.findByProjectIds,
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  countActiveGroupedByProject: mocks.countActiveGroupedByProject,
}));
vi.mock("#server/repositories/page.repo", () => ({
  countGroupedByProject: mocks.countGroupedByProject,
}));
vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  countGroupedByProject: mocks.countGroupedByProject,
}));
vi.mock("#server/repositories/onpage-daily.repo", () => ({
  findLatestSignalsByProjectIds: mocks.findLatestSignalsByProjectIds,
}));
vi.mock("#server/repositories/gsc-daily.repo", () => ({
  sumMetricsByPropertyIds: vi.fn(async () => []),
  sumByPropertyAndDate: vi.fn(async () => []),
}));
vi.mock("#server/repositories/user.repo", () => ({
  findNamesByIds: mocks.findNamesByIds,
}));
vi.mock("#server/services/settings/analytics-gate", () => ({
  listAnalyticsAccess: mocks.listAnalyticsAccess,
}));
vi.mock("#server/services/settings/ai-visibility-gate", () => ({
  ownersWithAiVisibility: mocks.ownersWithAiVisibility,
}));
vi.mock("#server/services/projects/sync-status", () => ({
  getProjectSyncStatusesForProperties:
    mocks.getProjectSyncStatusesForProperties,
  getProjectSyncStatuses: mocks.getProjectSyncStatuses,
}));

vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
vi.stubGlobal("createError", (input: object) =>
  Object.assign(new Error("http error"), input),
);

function makeGetEvent(url: string) {
  const req = new IncomingMessage(new Socket());
  req.method = "GET";
  req.url = url;
  return createEvent(req, new ServerResponse(req));
}

const TEAM_CZEPTER = {
  team: {
    id: 10,
    cuid: "team-czepter",
    name: "czepter",
    userId: "user-1",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
  },
  role: "owner" as const,
};

const PROJ_CZEPTER = {
  id: 101,
  cuid: "proj-czepter",
  name: "czepter.de",
  rootUrl: "https://czepter.de",
  userId: "user-1",
  teamId: 10,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  role: "owner" as const,
};

const PROJ_50MM = {
  id: 202,
  cuid: "proj-50mm",
  name: "50mm freunde",
  rootUrl: "https://50mm-freunde.de",
  userId: "user-1",
  teamId: 20,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  role: "owner" as const,
};

describe("server-side team filtering for GET /api/projects and MCP", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSession.mockResolvedValue({ user: { id: "user-1" } });
    mocks.isTeamsEnabled.mockResolvedValue(true);
    mocks.findTeamAccessByCuid.mockImplementation(
      async (cuid: string, userId: string) =>
        cuid === "team-czepter" && userId === "user-1" ? TEAM_CZEPTER : null,
    );
    mocks.listForMember.mockImplementation(
      async (_userId: string, teamId?: number) => {
        if (teamId === 10) return [PROJ_CZEPTER];
        return [PROJ_CZEPTER, PROJ_50MM];
      },
    );
    mocks.listForMemberAfterId.mockImplementation(
      async (
        _userId: string,
        _afterId: number | null,
        _limit: number,
        _onlyCuids?: readonly string[] | null,
        teamId?: number,
      ) => {
        if (teamId === 10) return [PROJ_CZEPTER];
        return [PROJ_CZEPTER, PROJ_50MM];
      },
    );
    mocks.listAnalyticsAccess.mockImplementation(
      async (_userId: string, ids: number[]) =>
        new Map(ids.map((id) => [id, { enabled: false }])),
    );
    mocks.listTeamsForUser.mockResolvedValue([TEAM_CZEPTER]);
    mocks.findNamesByIds.mockResolvedValue([{ id: "user-1", name: "Owner" }]);
  });

  it("filters projects server-side by ?team= on GET /api/projects", async () => {
    const handler = (await import("#server/api/projects/index.get")).default;

    const scoped = await handler(
      makeGetEvent("/api/projects?team=team-czepter"),
    );
    expect(mocks.listForMember).toHaveBeenCalledWith("user-1", 10);
    expect(scoped.projects.map((p: { id: string }) => p.id)).toEqual([
      "proj-czepter",
    ]);

    const all = await handler(makeGetEvent("/api/projects"));
    expect(all.projects.map((p: { id: string }) => p.id)).toEqual([
      "proj-czepter",
      "proj-50mm",
    ]);
  });

  it("rejects invalid team query parameters with 400 and foreign/disabled teams with 404 on GET /api/projects", async () => {
    const handler = (await import("#server/api/projects/index.get")).default;

    for (const q of [
      "?team=",
      "?team=bad!@%23",
      "?team=a&team=b",
      "?team[]=a",
      "?team[x]=1",
    ]) {
      await expect(
        handler(makeGetEvent(`/api/projects${q}`)),
        q,
      ).rejects.toMatchObject({ statusCode: 400 });
    }

    await expect(
      handler(makeGetEvent("/api/projects?team=team-foreign")),
    ).rejects.toMatchObject({ statusCode: 404 });

    mocks.isTeamsEnabled.mockResolvedValue(false);
    await expect(
      handler(makeGetEvent("/api/projects?team=team-czepter")),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("filters listProjectsForUser by teamCuid while keeping MCP listProjectsPageForUser compatible", async () => {
    const list = await listProjectsForUser(
      "user-1",
      new Date("2026-12-28T00:00:00Z"),
      "team-czepter",
    );
    expect(list.map((p) => p.cuid)).toEqual(["proj-czepter"]);

    const page = await listProjectsPageForUser("user-1", {
      limit: 25,
      cursor: null,
    });
    expect(mocks.listForMemberAfterId).toHaveBeenCalledWith(
      "user-1",
      null,
      26,
      undefined,
    );
    expect(page.items.map((p) => p.cuid)).toEqual([
      "proj-czepter",
      "proj-50mm",
    ]);

    const mcpRepo = {
      listProjectsForUser: vi.fn(async () => ({ items: [], nextCursor: null })),
      getProjectContextForUser: vi.fn(async () => null),
    };
    await rankheldListProjects(
      {},
      {
        userId: "user-1",
        clientId: "c1",
        scopes: ["rankheld:project:read"],
        resource: "r",
        tokenId: "t1",
      },
      mcpRepo,
    );
    expect(mcpRepo.listProjectsForUser).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user-1", limit: 25, cursor: null }),
    );
  });
});
