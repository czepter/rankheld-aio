import { describe, expect, it, vi } from "vitest";

import { rankheldGetProjectContext, rankheldListProjects } from "../projects";

const auth = {
  userId: "user_1",
  clientId: "client_1",
  scopes: ["rankheld:project:read" as const],
  resource: "https://rankheld.example.com/api/mcp",
  tokenId: "token_1",
};

describe("MCP project read tools", () => {
  it("scopes project listing to the authenticated user and clamps limits", async () => {
    const repo = {
      listProjectsForUser: vi.fn(async () => ({
        items: [
          {
            cuid: "project_1",
            name: "Rankheld",
            rootUrl: "https://rankheld.com",
            syncStatus: "ok",
            role: "owner" as const,
          },
        ],
        nextCursor: null,
      })),
      getProjectContextForUser: vi.fn(),
    };

    await expect(
      rankheldListProjects({ limit: 500, cursor: "42" }, auth, repo),
    ).resolves.toMatchObject({
      projects: [{ cuid: "project_1", name: "Rankheld", role: "owner" }],
      nextCursor: null,
    });
    expect(repo.listProjectsForUser).toHaveBeenCalledWith({
      userId: "user_1",
      limit: 100,
      cursor: 42,
    });
  });

  it("treats a non-numeric cursor as the first page instead of erroring", async () => {
    const repo = {
      listProjectsForUser: vi.fn(async () => ({
        items: [
          {
            cuid: "project_1",
            name: "Rankheld",
            rootUrl: "https://rankheld.com",
            syncStatus: "ok",
            role: "owner" as const,
          },
        ],
        nextCursor: null,
      })),
      getProjectContextForUser: vi.fn(),
    };

    await expect(
      rankheldListProjects({ cursor: "abc" }, auth, repo),
    ).resolves.toMatchObject({
      projects: [{ cuid: "project_1", name: "Rankheld", role: "owner" }],
      nextCursor: null,
    });
    // A non-finite cursor must reach the repository as `null` (page one),
    // never as `NaN` — the old code guarded with
    // `cursorId && Number.isFinite(cursorId)`; the service-layer rewrite
    // dropped that guard and turned `cursor: "abc"` into a reachable 500
    // (`gt(projects.id, NaN)` -> Postgres "invalid input syntax for bigint").
    expect(repo.listProjectsForUser).toHaveBeenCalledWith({
      userId: "user_1",
      limit: 25,
      cursor: null,
    });
  });

  it("returns a stable empty project list response", async () => {
    const repo = {
      listProjectsForUser: vi.fn(async () => ({ items: [], nextCursor: null })),
      getProjectContextForUser: vi.fn(),
    };

    await expect(rankheldListProjects({}, auth, repo)).resolves.toEqual({
      projects: [],
      nextCursor: null,
    });
  });

  it("requires owned project context", async () => {
    const repo = {
      listProjectsForUser: vi.fn(),
      getProjectContextForUser: vi.fn(async () => null),
    };

    await expect(
      rankheldGetProjectContext({ project_cuid: "foreign" }, auth, repo),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
