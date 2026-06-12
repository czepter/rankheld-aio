import { describe, expect, it, vi } from "vitest";

import { rankheldListSyncEvents } from "../sync-events";

const auth = {
  userId: "user_1",
  clientId: "client_1",
  scopes: ["rankheld:analysis:read" as const],
  resource: "https://rankheld.example.com/api/mcp",
  tokenId: "token_1",
};

describe("MCP sync events tool", () => {
  it("passes owner scope, cursor, and capped limit to the repository", async () => {
    const repo = {
      listSyncEventsForUser: vi.fn(async () => ({
        items: [{ cuid: "event_1", type: "completed", title: "Done" }],
        nextCursor: "event_2",
      })),
    };

    await expect(
      rankheldListSyncEvents(
        { project_cuid: "project_1", limit: 250, cursor: "event_0" },
        auth,
        repo,
      ),
    ).resolves.toEqual({
      events: [{ cuid: "event_1", type: "completed", title: "Done" }],
      nextCursor: "event_2",
    });
    expect(repo.listSyncEventsForUser).toHaveBeenCalledWith({
      userId: "user_1",
      projectCuid: "project_1",
      limit: 100,
      cursor: "event_0",
    });
  });
});
