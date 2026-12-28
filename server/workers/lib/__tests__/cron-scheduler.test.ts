import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const capturedCronCallbacks = vi.hoisted(
  () => new Map<string, () => Promise<void>>(),
);
const capturedCronOptions = vi.hoisted(
  () => new Map<string, { timezone?: string } | undefined>(),
);
const cronStopMock = vi.hoisted(() => vi.fn());

vi.mock("croner", () => ({
  Cron: vi.fn(function (
    expression: string,
    optionsOrCallback: { timezone?: string } | (() => Promise<void>),
    maybeCallback?: () => Promise<void>,
  ) {
    const callback =
      typeof optionsOrCallback === "function"
        ? optionsOrCallback
        : maybeCallback!;
    const options =
      typeof optionsOrCallback === "function" ? undefined : optionsOrCallback;
    capturedCronCallbacks.set(expression, callback);
    capturedCronOptions.set(expression, options);
    return { stop: cronStopMock };
  }),
}));

const aiVisibilitySweepAddMock = vi.hoisted(() => vi.fn(async () => undefined));
const serpReconcileAddMock = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("../../queues", () => ({
  queues: {
    aiVisibilitySweep: { add: aiVisibilitySweepAddMock },
    serpReconcile: { add: serpReconcileAddMock },
  },
}));

const recordWorkerTaskEventMock = vi.hoisted(() => vi.fn(async () => true));

vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent: recordWorkerTaskEventMock,
}));

const getAiVisibilityAccessMock = vi.hoisted(() =>
  vi.fn(async () => "all" as "off" | "admin" | "all"),
);

vi.mock("#server/services/ai-visibility/gate", () => ({
  getAiVisibilityAccess: getAiVisibilityAccessMock,
}));

const hasPendingResultMock = vi.hoisted(() => vi.fn(async () => false));
const hasRunningRunMock = vi.hoisted(() => vi.fn(async () => false));

vi.mock("#server/repositories/ai-visibility-result.repo", () => ({
  hasPending: hasPendingResultMock,
}));

vi.mock("#server/repositories/ai-visibility-run.repo", () => ({
  hasRunning: hasRunningRunMock,
}));

const { scheduleAiVisibilitySweep, scheduleSerpReconcile } =
  await import("../cron-scheduler");

const savedEnv = {
  login: process.env.DATAFORSEO_LOGIN,
  password: process.env.DATAFORSEO_PASSWORD,
};

function restoreDataForSeoEnv() {
  for (const [key, value] of [
    ["DATAFORSEO_LOGIN", savedEnv.login],
    ["DATAFORSEO_PASSWORD", savedEnv.password],
  ] as const) {
    if (value === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = value;
  }
}

describe("scheduleAiVisibilitySweep", () => {
  beforeEach(() => {
    capturedCronCallbacks.clear();
    capturedCronOptions.clear();
    aiVisibilitySweepAddMock.mockClear();
    recordWorkerTaskEventMock.mockClear();
    getAiVisibilityAccessMock.mockReset().mockResolvedValue("all");
    hasPendingResultMock.mockReset().mockResolvedValue(false);
    hasRunningRunMock.mockReset().mockResolvedValue(false);
  });

  it("skips enqueueing when neither pending results nor running runs exist", async () => {
    await scheduleAiVisibilitySweep();
    const tick = capturedCronCallbacks.get("*/5 * * * *");
    expect(tick).toBeDefined();
    expect(capturedCronOptions.get("*/5 * * * *")).toEqual({ timezone: "UTC" });

    // Simulate a full idle day (288 five-minute ticks).
    for (let i = 0; i < 288; i += 1) {
      await tick!();
    }

    expect(aiVisibilitySweepAddMock).not.toHaveBeenCalled();
    expect(recordWorkerTaskEventMock).not.toHaveBeenCalled();
    expect(hasPendingResultMock).toHaveBeenCalledTimes(288);
    expect(hasRunningRunMock).toHaveBeenCalledTimes(288);
  });

  it("skips the work pre-check entirely when AI visibility access is off", async () => {
    getAiVisibilityAccessMock.mockResolvedValueOnce("off");

    await scheduleAiVisibilitySweep();
    const tick = capturedCronCallbacks.get("*/5 * * * *");
    await tick!();

    expect(hasPendingResultMock).not.toHaveBeenCalled();
    expect(hasRunningRunMock).not.toHaveBeenCalled();
    expect(aiVisibilitySweepAddMock).not.toHaveBeenCalled();
  });

  it("enqueues when a pending result exists (including unposted rows without providerTaskId)", async () => {
    hasPendingResultMock.mockResolvedValueOnce(true);
    hasRunningRunMock.mockResolvedValueOnce(false);

    await scheduleAiVisibilitySweep();
    const tick = capturedCronCallbacks.get("*/5 * * * *");
    await tick!();

    expect(aiVisibilitySweepAddMock).toHaveBeenCalledTimes(1);
    expect(aiVisibilitySweepAddMock).toHaveBeenCalledWith(
      expect.stringMatching(/^ai-visibility-sweep-cron-\d+$/),
      { triggeredBy: "five-minute-cron" },
    );
    // Short-circuits: no need to query ai_visibility_runs when pending rows exist.
    expect(hasRunningRunMock).not.toHaveBeenCalled();
  });

  it("enqueues when zero pending results exist but a running run still needs to be closed", async () => {
    hasPendingResultMock.mockResolvedValueOnce(false);
    hasRunningRunMock.mockResolvedValueOnce(true);

    await scheduleAiVisibilitySweep();
    const tick = capturedCronCallbacks.get("*/5 * * * *");
    await tick!();

    expect(hasPendingResultMock).toHaveBeenCalledTimes(1);
    expect(hasRunningRunMock).toHaveBeenCalledTimes(1);
    expect(aiVisibilitySweepAddMock).toHaveBeenCalledTimes(1);
    expect(aiVisibilitySweepAddMock).toHaveBeenCalledWith(
      expect.stringMatching(/^ai-visibility-sweep-cron-\d+$/),
      { triggeredBy: "five-minute-cron" },
    );
  });
});

describe("scheduleSerpReconcile", () => {
  beforeEach(() => {
    capturedCronCallbacks.clear();
    capturedCronOptions.clear();
    serpReconcileAddMock.mockClear();
    recordWorkerTaskEventMock.mockClear();
  });

  afterEach(() => {
    restoreDataForSeoEnv();
  });

  it("skips enqueueing and audit events when DataForSEO is not configured", async () => {
    Reflect.deleteProperty(process.env, "DATAFORSEO_LOGIN");
    Reflect.deleteProperty(process.env, "DATAFORSEO_PASSWORD");

    await scheduleSerpReconcile();
    const tick = capturedCronCallbacks.get("*/30 * * * *");
    expect(tick).toBeDefined();
    expect(capturedCronOptions.get("*/30 * * * *")).toEqual({
      timezone: "UTC",
    });

    // Simulate a full day (48 thirty-minute ticks) on an unconfigured instance.
    for (let i = 0; i < 48; i += 1) {
      await tick!();
    }

    expect(serpReconcileAddMock).not.toHaveBeenCalled();
    expect(recordWorkerTaskEventMock).not.toHaveBeenCalled();
  });

  it("enqueues serp-reconcile when DataForSEO credentials are configured", async () => {
    process.env.DATAFORSEO_LOGIN = "dfs-login";
    process.env.DATAFORSEO_PASSWORD = "dfs-password";

    await scheduleSerpReconcile();
    const tick = capturedCronCallbacks.get("*/30 * * * *");
    await tick!();

    expect(serpReconcileAddMock).toHaveBeenCalledTimes(1);
    expect(serpReconcileAddMock).toHaveBeenCalledWith(
      expect.stringMatching(/^serp-reconcile-cron-\d+$/),
      { triggeredBy: "thirty-minute-cron" },
    );
    expect(recordWorkerTaskEventMock).toHaveBeenCalledTimes(2);
    expect(recordWorkerTaskEventMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        taskName: "serp-reconcile",
        eventType: "scheduled",
        status: "running",
      }),
    );
    expect(recordWorkerTaskEventMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        taskName: "serp-reconcile",
        eventType: "completed",
        status: "success",
        summary: { queued: 1 },
      }),
    );
  });
});
