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
          },
        ],
        nextCursor: null,
      })),
      getProjectContextForUser: vi.fn(),
    };

    await expect(
      rankheldListProjects({ limit: 500, cursor: "abc" }, auth, repo),
    ).resolves.toMatchObject({
      projects: [{ cuid: "project_1", name: "Rankheld" }],
      nextCursor: null,
    });
    expect(repo.listProjectsForUser).toHaveBeenCalledWith({
      userId: "user_1",
      limit: 100,
      cursor: "abc",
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
