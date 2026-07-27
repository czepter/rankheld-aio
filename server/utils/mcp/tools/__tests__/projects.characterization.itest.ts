import { expect, it } from "vitest";

import type { McpRequestAuth } from "#server/utils/mcp/auth";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import {
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const authFor = (userId: string): McpRequestAuth => ({
  userId,
  clientId: "characterization-client",
  scopes: [],
  resource: "https://example.com/mcp",
  tokenId: "characterization-token",
});

describeIntegration("MCP project tools characterization", () => {
  it("matches the committed list + context contract", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "mcp-char-user" });

      const synced = await makeProject({
        userId: user.id,
        cuid: "mcp-char-synced",
        name: "Synced Project",
        rootUrl: "https://synced.example.com",
      });
      await makeGscProperty({
        projectId: synced.id,
        userId: user.id,
        propertyUrl: "sc-domain:synced.example.com",
        lastSyncAt: new Date("2026-07-14T03:00:00.000Z"),
        lastSyncStatus: "completed",
      });

      await makeProject({
        userId: user.id,
        cuid: "mcp-char-bare",
        name: "Bare Project",
        rootUrl: "https://bare.example.com",
      });

      const handlers = createRankheldMcpToolHandlers();
      const auth = authFor(user.id);

      const list = await handlers.rankheld_list_projects({
        input: { limit: 25 },
        auth,
      });
      const syncedContext = await handlers.rankheld_get_project_context({
        input: { project_cuid: "mcp-char-synced" },
        auth,
      });
      const bareContext = await handlers.rankheld_get_project_context({
        input: { project_cuid: "mcp-char-bare" },
        auth,
      });

      expect({
        list: {
          ...list,
          projects: [...list.projects].sort((a, b) =>
            a.cuid.localeCompare(b.cuid),
          ),
        },
        syncedContext,
        bareContext,
      }).toMatchSnapshot();
    });
  });

  it("refuses a project owned by someone else", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const intruder = await makeUser();
      const project = await makeProject({ userId: owner.id });

      const handlers = createRankheldMcpToolHandlers();

      await expect(
        handlers.rankheld_get_project_context({
          input: { project_cuid: project.cuid },
          auth: authFor(intruder.id),
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
