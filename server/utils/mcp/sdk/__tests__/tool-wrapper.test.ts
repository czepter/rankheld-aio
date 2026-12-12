import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { wrapTool } from "../tool-wrapper";
import { issueConfirmToken } from "#server/utils/mcp/admin/confirm-token";
import { ServiceError } from "#server/services/errors";
import type { ToolRunContext } from "../tool-wrapper";

const audit = { insert: vi.fn().mockResolvedValue(undefined) };
const NOW = 1_800_000_000_000;

function ctx(overrides: Partial<ToolRunContext> = {}): ToolRunContext {
  return {
    principal: { kind: "admin", subject: "admin" },
    sessionId: "sess-1",
    requestId: "req-1",
    secret: "env-token",
    nowMs: () => NOW,
    ...overrides,
  };
}

const readDef = {
  name: "admin_list_schedules",
  description: "list",
  inputSchema: z.object({ limit: z.number().optional() }),
  outputSchema: z.any(),
  destructive: false,
  async run() {
    return { schedules: [] };
  },
};

const writeDef = {
  name: "admin_drain_queue",
  description: "drain",
  inputSchema: z.object({
    queueName: z.string(),
    confirmToken: z.string().optional(),
  }),
  outputSchema: z.any(),
  destructive: true,
  run: vi.fn().mockResolvedValue({ drained: 4 }),
};

describe("wrapTool", () => {
  it("runs a read tool and returns text + structuredContent", async () => {
    const wrapped = wrapTool(readDef, { audit });
    const res = await wrapped({}, ctx());
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toEqual({ schedules: [] });
    expect(JSON.parse(res.content[0].text)).toEqual({ schedules: [] });
    expect(audit.insert).toHaveBeenCalledWith(
      expect.objectContaining({ status: "ok", wasConfirmed: false }),
    );
  });

  it("rejects malformed input with isError, no run", async () => {
    const run = vi.fn();
    const wrapped = wrapTool({ ...readDef, run }, { audit });
    const res = await wrapped({ limit: "nope" }, ctx());
    expect(res.isError).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });

  it("returns a dry-run envelope with a confirmToken for a destructive tool", async () => {
    writeDef.run.mockClear();
    const wrapped = wrapTool(writeDef, { audit });
    const res = await wrapped({ queueName: "serp-enqueue" }, ctx());
    expect(writeDef.run).not.toHaveBeenCalled();
    expect(res.structuredContent).toEqual(
      expect.objectContaining({ requiresConfirmation: true }),
    );
    expect(
      typeof (res.structuredContent as { confirmToken?: unknown }).confirmToken,
    ).toBe("string");
    expect(audit.insert).toHaveBeenCalledWith(
      expect.objectContaining({ status: "dry_run" }),
    );
  });

  it("executes a destructive tool with a valid confirmToken", async () => {
    writeDef.run.mockClear();
    const confirmToken = issueConfirmToken({
      secret: "env-token",
      tool: "admin_drain_queue",
      normalizedArgs: { queueName: "serp-enqueue" },
      sessionId: "sess-1",
      nowMs: NOW,
    });
    const wrapped = wrapTool(writeDef, { audit });
    const res = await wrapped(
      { queueName: "serp-enqueue", confirmToken },
      ctx(),
    );
    expect(writeDef.run).toHaveBeenCalledTimes(1);
    expect(res.structuredContent).toEqual({ drained: 4 });
    expect(audit.insert).toHaveBeenCalledWith(
      expect.objectContaining({ status: "ok", wasConfirmed: true }),
    );
  });

  it("rejects a destructive tool with a bad confirmToken", async () => {
    writeDef.run.mockClear();
    const wrapped = wrapTool(writeDef, { audit });
    const res = await wrapped(
      { queueName: "serp-enqueue", confirmToken: "garbage" },
      ctx(),
    );
    expect(writeDef.run).not.toHaveBeenCalled();
    expect(res.isError).toBe(true);
    expect(audit.insert).toHaveBeenCalledWith(
      expect.objectContaining({ status: "confirm_rejected" }),
    );
  });

  // RE-RECORDED (security fix): this used to assert `res.content[0].text ===
  // "boom"` — the tool wrapper's fallback branch returned a non-ServiceError's
  // raw `.message` straight to the MCP client. That is exactly the leak this
  // boundary exists to close (a raw Postgres unique-violation naming an
  // internal table, an unexpected bug's message, etc., all reached the
  // client verbatim). The sanctioned behavior change: any error that is not
  // a `ServiceError` now gets a fixed generic client-facing message, while
  // the original detail still lands in the audit log for operators.
  it("maps a non-ServiceError thrown error to a generic client message, never the raw text", async () => {
    const wrapped = wrapTool(
      {
        ...readDef,
        run: async () => {
          throw new Error("boom");
        },
      },
      { audit },
    );
    const res = await wrapped({}, ctx());
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toBe("An unexpected error occurred.");
    expect(res.content[0].text).not.toBe("boom");
    expect(res.content[0].text).not.toContain("boom");
    expect(res.content[0].text).not.toContain("at ");
    // The real detail still lands in the audit log — server-side only.
    expect(audit.insert).toHaveBeenCalledWith(
      expect.objectContaining({ errorMessage: "boom" }),
    );
  });

  it("never leaks a raw driver error's message (e.g. a Postgres unique-violation naming an internal table) to the client", async () => {
    const internalDetail =
      'duplicate key value violates unique constraint "annotation_keyword_links_pkey"';
    const wrapped = wrapTool(
      {
        ...readDef,
        run: async () => {
          const dbError = new Error(internalDetail);
          (dbError as Error & { code?: string }).code = "23505";
          throw dbError;
        },
      },
      { audit },
    );
    const res = await wrapped({}, ctx());

    expect(res.isError).toBe(true);
    expect(res.content[0].text).toBe("An unexpected error occurred.");
    expect(res.content[0].text).not.toContain("annotation_keyword_links");
    expect(res.content[0].text).not.toContain(internalDetail);
    // Audit trail keeps the real detail for operators.
    expect(audit.insert).toHaveBeenCalledWith(
      expect.objectContaining({ errorMessage: internalDetail }),
    );
  });

  it("does not leak a non-404 ServiceError's internal message to the client", async () => {
    const internalDetail =
      "internal: user 42 lacks scope rankheld:analysis:read on property 991";
    const wrapped = wrapTool(
      {
        ...readDef,
        run: async () => {
          throw new ServiceError(403, internalDetail);
        },
      },
      { audit },
    );
    const res = await wrapped({}, ctx());

    expect(res.isError).toBe(true);
    expect(res.content[0].text).not.toBe(internalDetail);
    expect(res.content[0].text).not.toContain("user 42");
    // The real detail still lands in the audit log — server-side only.
    expect(audit.insert).toHaveBeenCalledWith(
      expect.objectContaining({ errorMessage: internalDetail }),
    );
  });

  it("still surfaces the same 404 message as before for a not-found ServiceError", async () => {
    const wrapped = wrapTool(
      {
        ...readDef,
        run: async () => {
          throw new ServiceError(404, "Project not found");
        },
      },
      { audit },
    );
    const res = await wrapped({}, ctx());

    expect(res.isError).toBe(true);
    expect(res.content[0].text).toBe("Project not found");
  });

  it("degrades an unmapped ServiceError status to a generic message", async () => {
    const wrapped = wrapTool(
      {
        ...readDef,
        run: async () => {
          throw new ServiceError(422, "some internal validation detail");
        },
      },
      { audit },
    );
    const res = await wrapped({}, ctx());

    expect(res.isError).toBe(true);
    expect(res.content[0].text).not.toContain("internal validation detail");
    expect(res.content[0].text).toBe("An unexpected error occurred.");
  });

  it("tells the client that the monthly SERP budget refused the change", async () => {
    const wrapped = wrapTool(
      {
        ...readDef,
        run: async () => {
          throw new ServiceError(409, "Monthly SERP budget exceeded", {
            code: "serp_budget_exceeded",
            limitUsd: 12.34,
            forecastBeforeUsd: 11.11,
            forecastAfterUsd: 99.99,
          });
        },
      },
      { audit },
    );
    const res = await wrapped({}, ctx());

    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/^Monthly SERP budget exceeded:/);
    expect(res.content[0].text).not.toMatch(/\d/);
  });

  it("keeps the generic text for any other conflict", async () => {
    const wrapped = wrapTool(
      {
        ...readDef,
        run: async () => {
          throw new ServiceError(409, "duplicate", { code: "other" });
        },
      },
      { audit },
    );
    const res = await wrapped({}, ctx());

    expect(res.content[0].text).toBe(
      "The request conflicts with existing state.",
    );
  });

  it("refuses a user principal on a tool that declares no scope", async () => {
    const run = vi.fn();
    const wrapped = wrapTool({ ...readDef, run }, { audit });
    const res = await wrapped(
      {},
      ctx({
        principal: { kind: "user", userId: "u", clientId: "c", scopes: [] },
      }),
    );

    expect(res.isError).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });

  describe("dryRun", () => {
    const previewDef = (dryRun: () => Promise<unknown>) => ({
      ...writeDef,
      run: vi.fn().mockResolvedValue({ drained: 4 }),
      dryRun,
    });

    it("puts what the tool says it would do into the envelope, and runs nothing", async () => {
      const def = previewDef(vi.fn().mockResolvedValue({ wouldSend: 3 }));
      const res = await wrapTool(def, { audit })(
        { queueName: "serp-enqueue" },
        ctx(),
      );

      expect(def.run).not.toHaveBeenCalled();
      expect(res.structuredContent).toMatchObject({
        requiresConfirmation: true,
        preview: { wouldSend: 3 },
      });
    });

    it("leaves `preview` out for a tool without a dry run", async () => {
      const res = await wrapTool(writeDef, { audit })(
        { queueName: "serp-enqueue" },
        ctx(),
      );

      expect(res.structuredContent).not.toHaveProperty("preview");
    });

    it("answers with the error, and no token, when the dry run fails", async () => {
      const def = previewDef(async () => {
        throw new ServiceError(404, "Project not found");
      });
      const res = await wrapTool(def, { audit })(
        { queueName: "serp-enqueue" },
        ctx(),
      );

      expect(res.isError).toBe(true);
      expect(res.structuredContent).toBeUndefined();
      expect(def.run).not.toHaveBeenCalled();
    });

    it("does not run the dry run again on the confirmed call", async () => {
      const dryRun = vi.fn().mockResolvedValue({ wouldSend: 1 });
      const def = previewDef(dryRun);
      const wrapped = wrapTool(def, { audit });
      const first = await wrapped({ queueName: "q" }, ctx());
      const { confirmToken } = first.structuredContent as {
        confirmToken: string;
      };

      await wrapped({ queueName: "q", confirmToken }, ctx());

      expect(dryRun).toHaveBeenCalledTimes(1);
      expect(def.run).toHaveBeenCalledTimes(1);
    });
  });
});
