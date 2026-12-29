import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { createEvent } from "h3";
import { beforeEach, describe, expect, it, vi } from "vitest";

import activityHandler from "#server/api/user/activity.get";
import notificationsHandler from "#server/api/user/notifications.get";
import usageHandler from "#server/api/user/usage.get";
import { ServiceError } from "#server/services/errors";
import { getUserInbox } from "#server/services/notifications/inbox";
import { getUserActivity } from "#server/services/users/activity";
import { getUserUsage } from "#server/services/users/usage";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  isTeamsEnabled: vi.fn<() => Promise<boolean>>(),
  findTeamAccessByCuid: vi.fn(),
  listForMember: vi.fn(),
  listOwnedByUser: vi.fn(),
  listRecentByProjectIds: vi.fn(),
  summarizeProblemsByProjectIds: vi.fn(),
  countActiveByProjectIds: vi.fn(),
  countByProjectIds: vi.fn(),
  listReauthRequiredByProjectIds: vi.fn(),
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
}));
vi.mock("#server/repositories/project.repo", () => ({
  listForMember: mocks.listForMember,
  listOwnedByUser: mocks.listOwnedByUser,
}));
vi.mock("#server/repositories/sync-event.repo", () => ({
  listRecentByProjectIds: mocks.listRecentByProjectIds,
  summarizeProblemsByProjectIds: mocks.summarizeProblemsByProjectIds,
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  countActiveByProjectIds: mocks.countActiveByProjectIds,
}));
vi.mock("#server/repositories/page.repo", () => ({
  countByProjectIds: mocks.countByProjectIds,
}));
vi.mock("#server/repositories/gsc-property.repo", () => ({
  listReauthRequiredByProjectIds: mocks.listReauthRequiredByProjectIds,
}));

function makeGetEvent(url: string) {
  const req = new IncomingMessage(new Socket());
  req.method = "GET";
  req.url = url;
  return createEvent(req, new ServerResponse(req));
}

const CZEPTER_TEAM = {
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

const CZEPTER_PROJECT = {
  id: 101,
  cuid: "proj-rankheld",
  name: "rankheld.de",
  userId: "user-1",
  teamId: 10,
  role: "owner" as const,
};

const OTHER_PROJECT = {
  id: 202,
  cuid: "proj-50mm",
  name: "50mm freunde",
  userId: "user-1",
  teamId: 20,
  role: "owner" as const,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSession.mockResolvedValue({ user: { id: "user-1" } });
  mocks.isTeamsEnabled.mockResolvedValue(true);
  mocks.findTeamAccessByCuid.mockImplementation(
    async (cuid: string, userId: string) =>
      cuid === "team-czepter" && userId === "user-1" ? CZEPTER_TEAM : null,
  );
  mocks.listForMember.mockImplementation(
    async (_userId: string, teamId?: number) => {
      if (teamId === 10) return [CZEPTER_PROJECT];
      return [CZEPTER_PROJECT, OTHER_PROJECT];
    },
  );
  mocks.listOwnedByUser.mockResolvedValue([CZEPTER_PROJECT, OTHER_PROJECT]);
  mocks.listRecentByProjectIds.mockImplementation(async (ids: number[]) =>
    [
      {
        projectId: 202,
        type: "serp-measurement-complete",
        createdAt: new Date("2026-12-28T07:00:00Z"),
      },
      {
        projectId: 101,
        type: "gsc-incremental-complete",
        createdAt: new Date("2026-12-28T06:30:00Z"),
      },
    ].filter((row) => ids.includes(row.projectId)),
  );
  mocks.countActiveByProjectIds.mockImplementation(async (ids: number[]) =>
    ids.includes(202) ? 26 : 0,
  );
  mocks.countByProjectIds.mockImplementation(async (ids: number[]) =>
    ids.includes(202) ? 194 : 31,
  );
  mocks.listReauthRequiredByProjectIds.mockImplementation(
    async (ids: number[]) =>
      [
        {
          projectId: 202,
          reauthRequiredAt: new Date("2026-12-27T10:00:00Z"),
        },
        {
          projectId: 101,
          reauthRequiredAt: new Date("2026-12-26T10:00:00Z"),
        },
      ].filter((row) => ids.includes(row.projectId)),
  );
  mocks.summarizeProblemsByProjectIds.mockImplementation(
    async (ids: number[]) =>
      [
        {
          projectId: 202,
          type: "serp-measurement-failed",
          newestAt: new Date("2026-12-28T06:00:00Z"),
          count: 3,
        },
      ].filter((row) => ids.includes(row.projectId)),
  );
});

describe("team-scoped user services", () => {
  it("scopes activity to the chosen team and excludes other teams", async () => {
    const scoped = await getUserActivity("user-1", "team-czepter");

    expect(mocks.listForMember).toHaveBeenCalledWith("user-1", 10);
    expect(mocks.listRecentByProjectIds).toHaveBeenCalledWith(
      [101],
      expect.any(Array),
      5,
    );
    expect(scoped.items).toEqual([
      {
        at: "2026-12-28T06:30:00.000Z",
        project: { id: "proj-rankheld", name: "rankheld.de" },
        area: "search-console",
        what: "Daten aktualisiert",
      },
    ]);
  });

  it("returns activity across all accessible properties when no team is passed", async () => {
    const all = await getUserActivity("user-1");

    expect(mocks.listForMember).toHaveBeenCalledWith("user-1", undefined);
    expect(all.items.map((item) => item.project.id)).toEqual([
      "proj-50mm",
      "proj-rankheld",
    ]);
  });

  it("scopes usage counts to the chosen team", async () => {
    const scoped = await getUserUsage("user-1", "team-czepter");

    expect(mocks.listForMember).toHaveBeenCalledWith("user-1", 10);
    expect(mocks.listOwnedByUser).not.toHaveBeenCalled();
    expect(scoped).toEqual({ trackedKeywords: 0, pages: 31 });
  });

  it("counts all owned properties for usage when no team is passed", async () => {
    const all = await getUserUsage("user-1");

    expect(mocks.listOwnedByUser).toHaveBeenCalledWith("user-1");
    expect(all).toEqual({ trackedKeywords: 26, pages: 194 });
  });

  it("scopes inbox notifications to the chosen team", async () => {
    const scoped = await getUserInbox(
      "user-1",
      new Date("2026-12-28T08:00:00Z"),
      "team-czepter",
    );

    expect(mocks.listForMember).toHaveBeenCalledWith("user-1", 10);
    expect(mocks.listReauthRequiredByProjectIds).toHaveBeenCalledWith(
      [101],
      "user-1",
    );
    expect(scoped.items).toEqual([
      {
        kind: "reauth",
        project: { id: "proj-rankheld", name: "rankheld.de" },
        at: "2026-12-26T10:00:00.000Z",
        count: null,
      },
    ]);
  });

  it("rejects an unknown or foreign team with 404 across all three services", async () => {
    await expect(getUserActivity("user-1", "team-50mm")).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(getUserUsage("user-1", "team-50mm")).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(
      getUserInbox("user-1", new Date(), "team-50mm"),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("rejects team filtering with 404 while teams.enabled is off, but keeps unscoped calls working", async () => {
    mocks.isTeamsEnabled.mockResolvedValue(false);

    await expect(
      getUserActivity("user-1", "team-czepter"),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(getUserUsage("user-1", "team-czepter")).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(
      getUserInbox("user-1", new Date(), "team-czepter"),
    ).rejects.toMatchObject({ statusCode: 404 });

    expect((await getUserActivity("user-1")).items).toHaveLength(2);
    expect(await getUserUsage("user-1")).toEqual({
      trackedKeywords: 26,
      pages: 194,
    });
    expect((await getUserInbox("user-1")).items).toHaveLength(3);
  });
});

describe("team query parameter on /api/user/* endpoints", () => {
  it("forwards ?team= to activity, usage and notifications handlers", async () => {
    const activity = await activityHandler(
      makeGetEvent("/api/user/activity?team=team-czepter"),
    );
    const usage = await usageHandler(
      makeGetEvent("/api/user/usage?team=team-czepter"),
    );
    const notifications = await notificationsHandler(
      makeGetEvent("/api/user/notifications?team=team-czepter"),
    );

    expect(activity.items.map((item) => item.project.id)).toEqual([
      "proj-rankheld",
    ]);
    expect(usage).toEqual({ trackedKeywords: 0, pages: 31 });
    expect(notifications.items.map((item) => item.project.id)).toEqual([
      "proj-rankheld",
    ]);
  });

  it("rejects empty, invalid, overlong, repeated, array and object team params with 400", async () => {
    const invalidQueries = [
      "?team=",
      "?team",
      "?team=%20%20",
      "?team=bad!@%23",
      `?team=${"a".repeat(65)}`,
      "?team=a&team=b",
      "?team[]=a&team[]=b",
      "?team[x]=1",
      "?team%5B%5D=a",
      "?team%5Bx%5D=1",
    ];

    for (const query of invalidQueries) {
      await expect(
        activityHandler(makeGetEvent(`/api/user/activity${query}`)),
        `activity ${query}`,
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        usageHandler(makeGetEvent(`/api/user/usage${query}`)),
        `usage ${query}`,
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        notificationsHandler(makeGetEvent(`/api/user/notifications${query}`)),
        `notifications ${query}`,
      ).rejects.toMatchObject({ statusCode: 400 });
    }
    expect(mocks.findTeamAccessByCuid).not.toHaveBeenCalled();
  });

  it("still returns 404 for syntactically valid foreign, unknown or disabled teams", async () => {
    await expect(
      activityHandler(makeGetEvent("/api/user/activity?team=team-50mm")),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      usageHandler(makeGetEvent("/api/user/usage?team=team-50mm")),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      notificationsHandler(
        makeGetEvent("/api/user/notifications?team=team-50mm"),
      ),
    ).rejects.toMatchObject({ statusCode: 404 });

    mocks.isTeamsEnabled.mockResolvedValue(false);
    await expect(
      activityHandler(makeGetEvent("/api/user/activity?team=team-czepter")),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      usageHandler(makeGetEvent("/api/user/usage?team=team-czepter")),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      notificationsHandler(
        makeGetEvent("/api/user/notifications?team=team-czepter"),
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
