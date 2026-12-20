import { describe, expect, it, vi } from "vitest";
import { rankheldGetAnnotationTimelineDef } from "../tools/annotations";
import { wrapTool } from "#server/utils/mcp/sdk/tool-wrapper";
import { ServiceError } from "#server/services/errors";

// The annotations MCP service (server/services/annotations/mcp.ts) is what
// actually raises ServiceError for this tool group (via
// requireProjectAccess). Stubbing the handler factory lets this test force a
// specific ServiceError out of that real call path — through the real
// `rankheldGetAnnotationTimelineDef` tool def and the real `wrapTool` —
// without needing a seeded database. `vi.mock` calls are hoisted above the
// imports above by Vitest at transform time (independent of source
// position), and the referenced `mockListAnnotationTimelineForUser` is
// declared with a `mock`-prefixed name so Vitest hoists its initializer
// along with the `vi.mock` call, avoiding a temporal-dead-zone reference.
const mockListAnnotationTimelineForUser = vi.fn();

vi.mock("#server/utils/mcp/tools/handlers", () => ({
  createRankheldMcpToolHandlers: () => ({
    rankheld_get_annotation_timeline: (args: unknown) => {
      const { input, auth } = args as {
        input: Record<string, unknown>;
        auth: { userId: string };
      };
      return mockListAnnotationTimelineForUser({
        userId: auth.userId,
        projectCuid: input.project_cuid,
        limit: 50,
      });
    },
  }),
}));

// Project access is covered against the database by the isolation matrix.
vi.mock("#server/services/mcp/access", () => ({
  requireMcpProjectAccess: vi.fn().mockResolvedValue({}),
}));

const audit = { insert: vi.fn().mockResolvedValue(undefined) };

function ctx() {
  return {
    principal: {
      kind: "user" as const,
      userId: "user-1",
      clientId: "client-1",
      scopes: ["rankheld:analysis:read"],
    },
    sessionId: "sess-1",
    requestId: "req-1",
    secret: "test-secret",
    nowMs: () => 1_800_000_000_000,
  };
}

describe("MCP annotations tool group error boundary", () => {
  it("does not leak a non-404 ServiceError raised by the annotations service to the MCP client", async () => {
    const internalDetail =
      "internal: annotation timeline query violated a check constraint on performance_annotations";
    mockListAnnotationTimelineForUser.mockRejectedValueOnce(
      new ServiceError(403, internalDetail),
    );

    const wrapped = wrapTool(rankheldGetAnnotationTimelineDef, { audit });
    const res = await wrapped({ project_cuid: "proj-1" }, ctx());

    expect(res.isError).toBe(true);
    expect(res.content[0]!.text).not.toBe(internalDetail);
    expect(res.content[0]!.text).not.toContain("check constraint");
    expect(res.content[0]!.text).toBe(
      "You do not have access to this resource.",
    );
    // The real detail still reaches the audit log — server-side only.
    expect(audit.insert).toHaveBeenCalledWith(
      expect.objectContaining({ errorMessage: internalDetail }),
    );
  });
});
