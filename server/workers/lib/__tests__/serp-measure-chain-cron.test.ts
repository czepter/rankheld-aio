import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cronCalls: [] as { expression: string; handler: () => Promise<void> }[],
  add: vi.fn(async () => undefined),
  recordWorkerTaskEvent: vi.fn(async () => true),
}));

vi.mock("croner", () => ({
  Cron: vi.fn(function (expression: string, handler: () => Promise<void>) {
    mocks.cronCalls.push({ expression, handler });
    return { stop: vi.fn() };
  }),
}));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
  }),
}));
vi.mock("#server/services/scheduling/fanout", () => ({}));
vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent: mocks.recordWorkerTaskEvent,
}));
vi.mock("../../queues", () => ({
  queues: { serpMeasureChain: { add: mocks.add } },
}));

describe("scheduleSerpMeasureChainTick", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.cronCalls.length = 0;
  });

  it("runs every five minutes and queues one job", async () => {
    const { scheduleSerpMeasureChainTick } = await import("../cron-scheduler");

    await scheduleSerpMeasureChainTick();

    expect(mocks.cronCalls[0]!.expression).toBe("*/5 * * * *");
    await mocks.cronCalls[0]!.handler();
    expect(mocks.add).toHaveBeenCalledTimes(1);
    expect(mocks.add).toHaveBeenCalledWith(
      expect.stringMatching(/^serp-measure-chain-cron-/),
      { triggeredBy: "five-minute-cron" },
    );
  });
});
