import { describe, expect, it } from "vitest";
import { issueConfirmToken, verifyConfirmToken } from "../confirm-token";

const base = {
  secret: "env-token",
  tool: "admin_drain_queue",
  normalizedArgs: { queueName: "serp-enqueue" },
  sessionId: "sess-1",
};

describe("confirm token", () => {
  it("verifies a token within the same minute bucket", () => {
    const nowMs = 1_800_000_000_000;
    const token = issueConfirmToken({ ...base, nowMs });
    expect(verifyConfirmToken({ ...base, token, nowMs })).toBe(true);
  });

  it("accepts the previous minute bucket (grace window)", () => {
    const nowMs = 1_800_000_000_000;
    const token = issueConfirmToken({ ...base, nowMs });
    expect(
      verifyConfirmToken({ ...base, token, nowMs: nowMs + 60_000 }),
    ).toBe(true);
  });

  it("rejects an expired token (2 buckets later)", () => {
    const nowMs = 1_800_000_000_000;
    const token = issueConfirmToken({ ...base, nowMs });
    expect(
      verifyConfirmToken({ ...base, token, nowMs: nowMs + 120_001 }),
    ).toBe(false);
  });

  it("rejects when args differ", () => {
    const nowMs = 1_800_000_000_000;
    const token = issueConfirmToken({ ...base, nowMs });
    expect(
      verifyConfirmToken({
        ...base,
        token,
        normalizedArgs: { queueName: "serp-derive" },
        nowMs,
      }),
    ).toBe(false);
  });

  it("rejects when sessionId differs", () => {
    const nowMs = 1_800_000_000_000;
    const token = issueConfirmToken({ ...base, nowMs });
    expect(
      verifyConfirmToken({ ...base, token, sessionId: "other", nowMs }),
    ).toBe(false);
  });
});
