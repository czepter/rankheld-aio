import { UnrecoverableError } from "bullmq";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";

import { processPageComparison } from "./page-comparison";

const mocks = vi.hoisted(() => ({
  runPageComparison: vi.fn(),
  isBrowserlessConfigured: vi.fn(() => true),
}));

vi.mock("#server/services/page-comparison/run", () => ({
  runPageComparison: mocks.runPageComparison,
}));
vi.mock("#server/infra/outbound/safe-fetch", () => ({ safeFetch: vi.fn() }));
vi.mock("../lib/browserless", () => ({
  isBrowserlessConfigured: mocks.isBrowserlessConfigured,
  renderContent: vi.fn(),
}));
vi.mock("../lib/cwv-measure", () => ({ measureUrl: vi.fn() }));

const job = (attemptsMade: number, attempts = 2) => ({
  data: { comparisonId: 7, projectId: 3 },
  id: "page-comparison-7",
  attemptsMade,
  opts: { attempts },
});

describe("processPageComparison", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isBrowserlessConfigured.mockReturnValue(true);
    mocks.runPageComparison.mockResolvedValue({ status: "done" });
  });

  it("runs the comparison by its id and reports the status", async () => {
    await expect(processPageComparison(job(0))).resolves.toEqual({
      status: "done",
    });
    expect(mocks.runPageComparison).toHaveBeenCalledWith(
      7,
      expect.any(Object),
      { lastAttempt: false },
    );
  });

  it("marks the last attempt", async () => {
    await processPageComparison(job(1));
    expect(mocks.runPageComparison.mock.calls[0]![2]).toEqual({
      lastAttempt: true,
    });
  });

  it("dead-letters a comparison that no longer exists", async () => {
    mocks.runPageComparison.mockRejectedValue(
      new ServiceError(404, "Comparison not found"),
    );
    await expect(processPageComparison(job(0))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
  });

  it("lets an unexpected failure retry", async () => {
    const failure = new Error("connection lost");
    mocks.runPageComparison.mockRejectedValue(failure);
    await expect(processPageComparison(job(0))).rejects.toBe(failure);
  });

  it("hands the run no browser functions when Browserless is not configured", async () => {
    mocks.isBrowserlessConfigured.mockReturnValue(false);
    await processPageComparison(job(0));
    const deps = mocks.runPageComparison.mock.calls[0]![1];
    expect(deps.renderPage).toBeNull();
    expect(deps.measure).toBeNull();
    expect(typeof deps.fetchPage).toBe("function");
  });

  it("hands the run the browser functions when it is configured", async () => {
    await processPageComparison(job(0));
    const deps = mocks.runPageComparison.mock.calls[0]![1];
    expect(typeof deps.renderPage).toBe("function");
    expect(typeof deps.measure).toBe("function");
  });
});
