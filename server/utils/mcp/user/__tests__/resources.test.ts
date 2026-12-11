import { describe, expect, it, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  registerRankheldResources,
  buildProjectCuidCompletion,
} from "../resources";
import type { OAuthUserPrincipal } from "#server/utils/mcp/sdk/principal";

// Project access is covered against the database by the isolation matrix.
vi.mock("#server/services/mcp/access", () => ({
  requireMcpProjectAccess: vi.fn().mockResolvedValue({}),
}));

const principal: OAuthUserPrincipal = {
  kind: "user",
  userId: "u1",
  clientId: "c1",
  scopes: ["rankheld:project:read"],
};

// No `rankheld:project:read` — only a write scope for an unrelated tool.
const narrowPrincipal: OAuthUserPrincipal = {
  kind: "user",
  userId: "u1",
  clientId: "c1",
  scopes: ["rankheld:annotation:write"],
};

function getResourceReadCallback(server: McpServer) {
  return (
    server as unknown as {
      _registeredResourceTemplates: Record<
        string,
        {
          readCallback: (u: URL, v: Record<string, string>) => Promise<unknown>;
        }
      >;
    }
  )._registeredResourceTemplates["project-context"]!.readCallback;
}

describe("registerRankheldResources", () => {
  it("project-context resource returns the project context payload as text", async () => {
    const handlers = {
      rankheld_get_project_context: vi
        .fn()
        .mockResolvedValue({ cuid: "p1", name: "Demo" }),
    } as never;
    const server = new McpServer({ name: "t", version: "0" });
    registerRankheldResources(server, principal, { handlers });
    const readCallback = getResourceReadCallback(server);
    const res = (await readCallback(new URL("project-context://p1"), {
      project_cuid: "p1",
    })) as { contents: { text: string }[] };
    expect(JSON.parse(res.contents[0]!.text)).toEqual({
      cuid: "p1",
      name: "Demo",
    });
  });

  it("rejects the project-context read when the principal lacks rankheld:project:read", async () => {
    const getProjectContext = vi
      .fn()
      .mockResolvedValue({ cuid: "p1", name: "Demo" });
    const handlers = {
      rankheld_get_project_context: getProjectContext,
    } as never;
    const server = new McpServer({ name: "t", version: "0" });
    registerRankheldResources(server, narrowPrincipal, { handlers });
    const readCallback = getResourceReadCallback(server);
    await expect(
      readCallback(new URL("project-context://p1"), { project_cuid: "p1" }),
    ).rejects.toThrow(/rankheld:project:read/);
    expect(getProjectContext).not.toHaveBeenCalled();
  });
});

describe("buildProjectCuidCompletion", () => {
  it("returns matching cuids filtered by prefix", async () => {
    const handlers = {
      rankheld_list_projects: vi.fn().mockResolvedValue({
        projects: [{ cuid: "abc1" }, { cuid: "abd2" }, { cuid: "xyz9" }],
        nextCursor: null,
      }),
    } as never;
    const complete = buildProjectCuidCompletion(principal, { handlers });
    const res = await complete("ab");
    expect(res.values).toEqual(["abc1", "abd2"]);
  });

  it("returns empty values without calling the handler when the principal lacks rankheld:project:read", async () => {
    const listProjects = vi.fn().mockResolvedValue({
      projects: [{ cuid: "abc1" }],
      nextCursor: null,
    });
    const handlers = { rankheld_list_projects: listProjects } as never;
    const complete = buildProjectCuidCompletion(narrowPrincipal, { handlers });
    const res = await complete("");
    expect(res.values).toEqual([]);
    expect(listProjects).not.toHaveBeenCalled();
  });
});
