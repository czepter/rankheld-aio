import { describe, expect, it, vi } from "vitest";

import { rankheldSetProjectContext } from "../project-context";

const auth = {
  userId: "user_1",
  clientId: "client_1",
  scopes: ["rankheld:context:write" as const],
  resource: "https://rankheld.example.com/api/mcp",
  tokenId: "token_1",
};

describe("MCP project context write tool", () => {
  it("rejects context content over 32 KB", async () => {
    const repo = { upsertProjectContextForUser: vi.fn() };

    await expect(
      rankheldSetProjectContext(
        {
          project_cuid: "project_1",
          context_key: "rules",
          content: "x".repeat(32 * 1024 + 1),
        },
        auth,
        repo,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects secret-like content", async () => {
    const repo = { upsertProjectContextForUser: vi.fn() };

    await expect(
      rankheldSetProjectContext(
        {
          project_cuid: "project_1",
          context_key: "rules",
          content: "API_KEY=secret",
        },
        auth,
        repo,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("replaces context by project, user, and key", async () => {
    const repo = {
      upsertProjectContextForUser: vi.fn(async () => ({ cuid: "ctx_1" })),
    };

    await expect(
      rankheldSetProjectContext(
        {
          project_cuid: "project_1",
          context_key: "rules",
          content: "No legacy blog work.",
          content_type: "text/markdown",
        },
        auth,
        repo,
      ),
    ).resolves.toEqual({ context: { cuid: "ctx_1" } });
    expect(repo.upsertProjectContextForUser).toHaveBeenCalledWith({
      userId: "user_1",
      clientId: "client_1",
      projectCuid: "project_1",
      contextKey: "rules",
      content: "No legacy blog work.",
      contentType: "text/markdown",
    });
  });
});
