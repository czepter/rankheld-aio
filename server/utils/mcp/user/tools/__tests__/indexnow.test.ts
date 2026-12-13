import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ToolRunContext } from "#server/utils/mcp/sdk/tool-wrapper";

import { rankheldSubmitIndexNowDef } from "../indexnow";

const mocks = vi.hoisted(() => ({
  retryAfter: vi.fn(),
  submitUrls: vi.fn(),
}));
vi.mock("#server/utils/indexnow-rate-limit", () => ({
  indexNowRetryAfterSeconds: mocks.retryAfter,
}));
vi.mock("#server/services/indexnow/submit", () => ({
  submitUrls: mocks.submitUrls,
  previewSubmission: vi.fn(),
}));
vi.mock("#server/services/indexnow/key", () => ({
  getOverview: vi.fn(),
  listSubmissions: vi.fn(),
}));

const ctx = {
  principal: {
    kind: "user",
    userId: "u1",
    clientId: "c1",
    scopes: ["rankheld:indexing:write"],
    projectCuids: ["p1"],
  },
} as unknown as ToolRunContext;

const run = () =>
  rankheldSubmitIndexNowDef.run({
    input: { project_cuid: "p1", urls: ["https://example.com/a"] },
    ctx,
  } as never);

describe("rankheld_submit_indexnow", () => {
  beforeEach(() => {
    mocks.retryAfter.mockReset();
    mocks.submitUrls.mockReset();
  });

  it("is not marked idempotent: a repeat sends again", () => {
    expect(rankheldSubmitIndexNowDef.annotations?.idempotentHint).toBe(false);
  });

  it("counts a confirmed call against the project's allowance, and sends", async () => {
    mocks.retryAfter.mockResolvedValue(null);
    mocks.submitUrls.mockResolvedValue({ sent: 1 });

    expect(await run()).toMatchObject({ status: "submitted", sent: 1 });
    expect(mocks.retryAfter).toHaveBeenCalledWith("submit", "u1", "p1");
  });

  it("answers rate_limited, and sends nothing, over the allowance", async () => {
    mocks.retryAfter.mockResolvedValue(120);

    expect(await run()).toMatchObject({
      status: "rate_limited",
      retryAfterSeconds: 120,
    });
    expect(mocks.submitUrls).not.toHaveBeenCalled();
  });
});
