import { expect, it } from "vitest";

import type { McpRequestAuth } from "#server/utils/mcp/auth";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import {
  makeProject,
  makeProjectMember,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const authFor = (userId: string): McpRequestAuth => ({
  userId,
  clientId: "role-client",
  scopes: [],
  resource: "https://example.com/mcp",
  tokenId: "role-token",
});

describeIntegration("MCP rankheld_list_projects role", () => {
  it("reports the caller's role per project: owner, editor, viewer", async () => {
    await withCleanDb(async () => {
      const me = await makeUser({ id: "role-me", email: "me@example.com" });
      const other = await makeUser({
        id: "role-other",
        email: "other@example.com",
      });

      await makeProject({ userId: me.id, cuid: "role-own" });
      const shared = await makeProject({
        userId: other.id,
        cuid: "role-shared-edit",
      });
      const readOnly = await makeProject({
        userId: other.id,
        cuid: "role-shared-view",
      });
      await makeProject({ userId: other.id, cuid: "role-foreign" });
      await makeProjectMember({
        projectId: shared.id,
        userId: me.id,
        role: "editor",
      });
      await makeProjectMember({
        projectId: readOnly.id,
        userId: me.id,
        role: "viewer",
      });

      const handlers = createRankheldMcpToolHandlers();
      const { projects } = await handlers.rankheld_list_projects({
        input: { limit: 25 },
        auth: authFor(me.id),
      });

      expect(Object.fromEntries(projects.map((p) => [p.cuid, p.role]))).toEqual(
        {
          "role-own": "owner",
          "role-shared-edit": "editor",
          "role-shared-view": "viewer",
        },
      );
    });
  });
});
