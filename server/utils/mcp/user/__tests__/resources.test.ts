import { describe, expect, it, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerRankheldResources, buildProjectCuidCompletion } from "../resources";
import type { OAuthUserPrincipal } from "#server/utils/mcp/sdk/principal";

const principal: OAuthUserPrincipal = {
  kind: "user",
  userId: "u1",
  clientId: "c1",
  scopes: ["rankheld:project:read"],
};

describe("registerRankheldResources", () => {
  it("project-context resource returns the project context payload as text", async () => {
    const handlers = {
      rankheld_get_project_context: vi
        .fn()
        .mockResolvedValue({ cuid: "p1", name: "Demo" }),
    } as never;
    const server = new McpServer({ name: "t", version: "0" });
    registerRankheldResources(server, principal, { handlers });
    const entry = (
      server as unknown as {
        _registeredResourceTemplates: Record<
          string,
          {
            readCallback: (
              u: URL,
              v: Record<string, string>,
            ) => Promise<unknown>;
          }
        >;
      }
    )._registeredResourceTemplates["project-context"]!;
    const res = (await entry.readCallback(new URL("project-context://p1"), {
      project_cuid: "p1",
    })) as { contents: { text: string }[] };
    expect(JSON.parse(res.contents[0]!.text)).toEqual({
      cuid: "p1",
      name: "Demo",
    });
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
});
