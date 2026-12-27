import { beforeEach, describe, expect, it, vi } from "vitest";

const { executeMock } = vi.hoisted(() => ({
  executeMock:
    vi.fn<(sql: string, params: unknown[]) => Promise<unknown[][]>>(),
}));

vi.mock("#server/db", async () => {
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const postgresSchema = await import("#server/db/schema.postgres");
  const fakeClient = {
    options: {
      parsers: {} as Record<string, unknown>,
      serializers: {} as Record<string, unknown>,
    },
    unsafe: (query: string, params: unknown[]) => ({
      values: () => executeMock(query, params),
    }),
  };
  return {
    db: drizzle(fakeClient as never, { schema: postgresSchema }),
  };
});

const { listBlockedSpenders } =
  await import("#server/repositories/account-deletion.repo");
const { listWithBacklinkArchive } =
  await import("#server/repositories/project.repo");
const { listWatched } = await import("#server/repositories/domain-watch.repo");

describe("banned account repository filters", () => {
  beforeEach(() => {
    executeMock.mockReset();
  });

  describe("account-deletion.repo: listBlockedSpenders", () => {
    it("returns [] without querying when userIds is empty", async () => {
      await expect(listBlockedSpenders([])).resolves.toEqual([]);
      expect(executeMock).not.toHaveBeenCalled();
    });

    it("excludes banned accounts via user.banned_at IS NULL alongside missing and deleting accounts", async () => {
      const users = [
        { id: "u-active", bannedAt: null as Date | null },
        { id: "u-banned", bannedAt: new Date("2026-12-01T00:00:00Z") },
        { id: "u-deleting", bannedAt: null as Date | null },
      ];
      const deletingUserIds = new Set(["u-deleting"]);

      executeMock.mockImplementationOnce(async (query, params) => {
        expect(query).toContain('"user"."id" in ($1, $2, $3, $4)');
        expect(query).toContain('"user"."banned_at" is null');
        expect(query).toContain(
          'not exists (select 1 from "account_deletions"',
        );
        expect(query).toContain('"account_deletions"."status" <> $5');
        expect(params).toEqual([
          "u-active",
          "u-banned",
          "u-deleting",
          "u-missing",
          "done",
        ]);

        const requested = new Set(params.slice(0, 4) as string[]);
        return users
          .filter(
            (u) =>
              requested.has(u.id) &&
              u.bannedAt === null &&
              !deletingUserIds.has(u.id),
          )
          .map((u) => [u.id]);
      });

      const blocked = await listBlockedSpenders([
        "u-active",
        "u-banned",
        "u-deleting",
        "u-missing",
      ]);

      expect(blocked).toEqual(["u-banned", "u-deleting", "u-missing"]);
      expect(blocked).not.toContain("u-active");
    });

    it("allows a previously banned account again once bannedAt is cleared", async () => {
      executeMock.mockResolvedValueOnce([["u-unbanned"]]);

      const blocked = await listBlockedSpenders(["u-unbanned"]);

      expect(executeMock).toHaveBeenCalledTimes(1);
      expect(executeMock.mock.calls[0]![0]).toContain(
        '"user"."banned_at" is null',
      );
      expect(blocked).toEqual([]);
    });
  });

  describe("project.repo: listWithBacklinkArchive", () => {
    it("joins user and filters out banned owners so cron does not enqueue dead jobs", async () => {
      executeMock.mockResolvedValueOnce([
        [10, "proj-active", "https://active.example", "daily"],
      ]);

      const rows = await listWithBacklinkArchive();

      expect(executeMock).toHaveBeenCalledTimes(1);
      const [query, params] = executeMock.mock.calls[0]!;
      expect(query).toContain(
        'inner join "user" on "user"."id" = "projects"."user_id"',
      );
      expect(query).toContain('"projects"."backlink_archive_interval" <> $1');
      expect(query).toContain('"user"."banned_at" is null');
      expect(params).toEqual(["off"]);
      expect(rows).toEqual([
        {
          id: 10,
          cuid: "proj-active",
          rootUrl: "https://active.example",
          interval: "daily",
        },
      ]);
    });
  });

  describe("domain-watch.repo: listWatched", () => {
    it("joins user and filters out banned owners so cron does not enqueue dead jobs", async () => {
      executeMock.mockResolvedValueOnce([[20, "proj-watched", "weekly"]]);

      const rows = await listWatched();

      expect(executeMock).toHaveBeenCalledTimes(1);
      const [query, params] = executeMock.mock.calls[0]!;
      expect(query).toContain(
        'inner join "projects" on "projects"."id" = "domain_watches"."project_id"',
      );
      expect(query).toContain(
        'inner join "user" on "user"."id" = "projects"."user_id"',
      );
      expect(query).toContain('"domain_watches"."interval" <> $1');
      expect(query).toContain('"user"."banned_at" is null');
      expect(params).toEqual(["off"]);
      expect(rows).toEqual([
        { projectId: 20, cuid: "proj-watched", interval: "weekly" },
      ]);
    });
  });
});
