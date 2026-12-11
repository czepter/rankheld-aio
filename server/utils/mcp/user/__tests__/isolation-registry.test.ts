import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  ISOLATION_FIXTURES,
  isolationRegistryProblems,
} from "#server/test/mcp-isolation-fixtures";
import type { UserToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import { RANKHELD_USER_TOOL_DEFS } from "../tool-defs";

vi.mock("#server/utils/mcp/tools/handlers", () => ({
  createRankheldMcpToolHandlers: () => ({}),
}));

const fakeDef = (
  overrides: Partial<UserToolDef<unknown>> = {},
): UserToolDef<unknown> => ({
  name: "rankheld_new_tool",
  description: "",
  inputSchema: z.object({ project_cuid: z.string() }),
  outputSchema: z.looseObject({}),
  destructive: false,
  scope: "rankheld:project:read",
  access: { project: { param: "project_cuid" } },
  run: async () => ({}),
  ...overrides,
});

const fixture = { rankheld_new_tool: { input: () => ({}) } };

describe("isolation matrix covers the whole tool registry", () => {
  it("has a fixture for every tool and declares every id field", () => {
    expect(isolationRegistryProblems(RANKHELD_USER_TOOL_DEFS)).toEqual([]);
    expect(Object.keys(ISOLATION_FIXTURES)).toHaveLength(
      RANKHELD_USER_TOOL_DEFS.length,
    );
  });

  it("registers every tool def that a tool file exports", async () => {
    const dir = fileURLToPath(new URL("../tools", import.meta.url));
    const exported: string[] = [];
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".ts")) continue;
      const module = await import(`../tools/${file.slice(0, -3)}.ts`);
      for (const [key, value] of Object.entries(module)) {
        if (key.endsWith("Def"))
          exported.push((value as { name: string }).name);
      }
    }
    expect(exported.sort()).toEqual(
      RANKHELD_USER_TOOL_DEFS.map((def) => def.name).sort(),
    );
  });

  it("names a tool without a fixture", () => {
    expect(isolationRegistryProblems([fakeDef()], {})).toEqual([
      "add an isolation fixture for rankheld_new_tool",
    ]);
  });

  it("names a tool without scope or access", () => {
    const def = fakeDef({ access: undefined });
    expect(isolationRegistryProblems([def], fixture)).toEqual([
      "rankheld_new_tool: declare scope and access",
    ]);
  });

  it("names a fixture without a tool", () => {
    expect(isolationRegistryProblems([], fixture)).toEqual([
      "remove the isolation fixture for rankheld_new_tool: no such tool",
    ]);
  });

  it("names a tool with an undeclared id field, nested ones included", () => {
    const def = fakeDef({
      inputSchema: z.object({
        project_cuid: z.string(),
        report_cuid: z.string().optional(),
        filter: z.object({ tag_ids: z.array(z.string()) }).optional(),
      }),
    });
    expect(isolationRegistryProblems([def], fixture)).toEqual([
      'rankheld_new_tool: field "report_cuid" is not declared in access',
      'rankheld_new_tool: field "tag_ids" is not declared in access',
    ]);
  });

  it("names a tool whose child kind has no fixture id", () => {
    const def = fakeDef({
      inputSchema: z.object({
        project_cuid: z.string(),
        report_cuid: z.string(),
      }),
      access: {
        project: { param: "project_cuid" },
        children: [{ param: "report_cuid", kind: "report" as never }],
      },
    });
    expect(isolationRegistryProblems([def], fixture)).toEqual([
      'rankheld_new_tool: no fixture id for child kind "report"',
    ]);
  });
});
