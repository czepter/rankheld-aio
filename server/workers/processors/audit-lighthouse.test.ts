import { UnrecoverableError } from "bullmq";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { UrlValidationError } from "#server/infra/outbound/url-policy";

import { processAuditLighthouse } from "./audit-lighthouse";

const mocks = vi.hoisted(() => ({
  findMeasurement: vi.fn(),
  recordFailedMeasurement: vi.fn(async () => {}),
  recordMeasurement: vi.fn(async () => {}),
  measureUrl: vi.fn(),
  isBrowserlessConfigured: vi.fn(() => true),
}));

vi.mock("#server/services/audit/lighthouse", () => ({
  findMeasurement: mocks.findMeasurement,
  recordFailedMeasurement: mocks.recordFailedMeasurement,
  recordMeasurement: mocks.recordMeasurement,
}));
vi.mock("../lib/browserless", () => ({
  isBrowserlessConfigured: mocks.isBrowserlessConfigured,
}));
vi.mock("../lib/cwv-measure", () => ({
  durationOf: () => 1234,
  measureUrl: mocks.measureUrl,
}));

const job = (attemptsMade: number, attempts = 2) => ({
  data: { lighthouseRunId: 5, runId: 1, projectId: 2 },
  id: "audit-lighthouse-5",
  attemptsMade,
  opts: { attempts },
});

describe("processAuditLighthouse settles its row", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isBrowserlessConfigured.mockReturnValue(true);
    mocks.findMeasurement.mockResolvedValue({
      row: { id: 5, runId: 1, url: "https://example.com/", device: "mobile" },
      run: { id: 1 },
    });
  });

  it("leaves the row pending after a failed first attempt that will be retried", async () => {
    mocks.measureUrl.mockRejectedValue(new Error("timeout"));

    await expect(processAuditLighthouse(job(0))).rejects.toThrow("timeout");

    expect(mocks.recordFailedMeasurement).not.toHaveBeenCalled();
  });

  it("fails the row on the last attempt", async () => {
    mocks.measureUrl.mockRejectedValue(new Error("timeout"));

    await expect(processAuditLighthouse(job(1))).rejects.toThrow("timeout");

    expect(mocks.recordFailedMeasurement).toHaveBeenCalledWith(5, 1, {
      errorMessage: "timeout",
      runDurationMs: 1234,
    });
  });

  it("fails the row at once on a permanent error, which BullMQ does not retry", async () => {
    mocks.measureUrl.mockRejectedValue(
      new UrlValidationError("private address", "PRIVATE_IP_DETECTED"),
    );

    const error = await processAuditLighthouse(job(0)).catch(
      (thrown: unknown) => thrown,
    );

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(mocks.recordFailedMeasurement).toHaveBeenCalledWith(
      5,
      1,
      expect.objectContaining({ errorMessage: "private address" }),
    );
  });

  it("fails the row when Browserless is not configured", async () => {
    mocks.isBrowserlessConfigured.mockReturnValue(false);

    await expect(processAuditLighthouse(job(0))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );

    expect(mocks.recordFailedMeasurement).toHaveBeenCalledWith(5, 1, {
      errorMessage: "BROWSERLESS_NOT_CONFIGURED",
      runDurationMs: 0,
    });
  });
});
