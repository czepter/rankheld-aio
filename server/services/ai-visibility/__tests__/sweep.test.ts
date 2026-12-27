import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AiVisibilityResultRow } from "#server/repositories/ai-visibility-result.repo";

import { sweepAiVisibility } from "../sweep";
import chatgptAnswer from "./fixtures/chatgpt-task-get.json";

const mocks = vi.hoisted(() => ({
  isDataForSeoConfigured: vi.fn(),
  getAiVisibilityAccess: vi.fn(),
  listPendingUnconfirmed: vi.fn(),
  bindProviderTaskId: vi.fn(),
  listAwaiting: vi.fn(),
  claim: vi.fn(),
  failPendingPostedBefore: vi.fn(),
  closeCompleted: vi.fn(),
  findByProject: vi.fn(),
  findProjectByIdAsSystem: vi.fn(),
  adjustPostedSerpTaskCost: vi.fn(),
  getDataForSeoTask: vi.fn(),
  listReadyDataForSeoTasks: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    warn: mocks.logWarn,
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

vi.mock("#server/infra/provider/dataforseo-http", () => ({
  isDataForSeoConfigured: mocks.isDataForSeoConfigured,
}));

vi.mock("../gate", () => ({
  getAiVisibilityAccess: mocks.getAiVisibilityAccess,
}));

vi.mock("#server/repositories/ai-visibility-result.repo", () => ({
  listPendingUnconfirmed: mocks.listPendingUnconfirmed,
  bindProviderTaskId: mocks.bindProviderTaskId,
  listAwaiting: mocks.listAwaiting,
  claim: mocks.claim,
  failPendingPostedBefore: mocks.failPendingPostedBefore,
}));

vi.mock("#server/repositories/ai-visibility-run.repo", () => ({
  closeCompleted: mocks.closeCompleted,
}));

vi.mock("#server/repositories/ai-visibility-settings.repo", () => ({
  findByProject: mocks.findByProject,
}));

vi.mock("#server/services/projects/access", () => ({
  findProjectByIdAsSystem: mocks.findProjectByIdAsSystem,
}));

vi.mock("#server/services/provider/task-ledger", () => ({
  adjustPostedSerpTaskCost: mocks.adjustPostedSerpTaskCost,
}));

vi.mock("#server/workers/lib/serp/dataforseo-tasks", () => ({
  getDataForSeoTask: mocks.getDataForSeoTask,
  listReadyDataForSeoTasks: mocks.listReadyDataForSeoTasks,
}));

const NOW = new Date("2026-12-27T12:00:00Z");
const POSTED_AT = new Date("2026-12-27T11:50:00Z");

function pendingRow(
  overrides: Partial<AiVisibilityResultRow> = {},
): AiVisibilityResultRow {
  return {
    id: 1,
    runId: 10,
    projectId: 100,
    questionVersionId: 20,
    engine: "chatgpt",
    state: "pending",
    mentioned: null,
    linked: null,
    answerText: null,
    sources: null,
    failureCode: null,
    providerTaskId: null,
    tag: "ai-visibility:run-cuid-1:20:chatgpt",
    postedAt: POSTED_AT,
    checkedAt: null,
    costUsd: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.isDataForSeoConfigured.mockReturnValue(true);
  mocks.getAiVisibilityAccess.mockResolvedValue("everyone");
  mocks.listPendingUnconfirmed.mockResolvedValue([]);
  mocks.bindProviderTaskId.mockResolvedValue(true);
  mocks.listAwaiting.mockResolvedValue([]);
  mocks.claim.mockResolvedValue(true);
  mocks.failPendingPostedBefore.mockResolvedValue(0);
  mocks.closeCompleted.mockResolvedValue(0);
  mocks.findProjectByIdAsSystem.mockResolvedValue({
    id: 100,
    rootUrl: "https://lacasadelcaffe.com",
  });
  mocks.findByProject.mockResolvedValue({
    projectId: 100,
    brandName: "La Casa Del Caffe",
    brandVariants: [],
  });
  mocks.adjustPostedSerpTaskCost.mockResolvedValue(undefined);
});

describe("sweepAiVisibility — tasks_ready recovery", () => {
  it("skips all tasks_ready calls when no unconfirmed rows exist", async () => {
    mocks.listPendingUnconfirmed.mockResolvedValue([]);
    mocks.listAwaiting.mockResolvedValue([]);

    const summary = await sweepAiVisibility(NOW);

    expect(mocks.listReadyDataForSeoTasks).not.toHaveBeenCalled();
    expect(mocks.bindProviderTaskId).not.toHaveBeenCalled();
    expect(summary).toEqual({
      recovered: 0,
      done: 0,
      no_answer: 0,
      failed: 0,
      pending: 0,
      timedOut: 0,
      runsClosed: 0,
    });
  });

  it("matches unconfirmed rows by exact tag, ignores foreign tags, binds task id, and imports the paid answer", async () => {
    const row = pendingRow();
    mocks.listPendingUnconfirmed.mockResolvedValue([row]);
    mocks.listReadyDataForSeoTasks.mockResolvedValue([
      { id: "foreign-empty-tag", tag: "" },
      { id: "foreign-other-tool", tag: "other-tool:123" },
      { id: "foreign-instance", tag: "ai-visibility:other-run:20:chatgpt" },
      { id: "foreign-prefix", tag: `${row.tag}:extra` },
      { id: "recovered-task-1", tag: row.tag },
    ]);
    // Simulate DB state after bindProviderTaskId: row now appears in listAwaiting.
    const boundRows: AiVisibilityResultRow[] = [];
    mocks.bindProviderTaskId.mockImplementation(
      async (id: number, providerTaskId: string) => {
        if (id === row.id) {
          boundRows.push({ ...row, providerTaskId });
          return true;
        }
        return false;
      },
    );
    mocks.listAwaiting.mockImplementation(async () => boundRows);
    mocks.getDataForSeoTask.mockResolvedValue(chatgptAnswer);

    const summary = await sweepAiVisibility(NOW);

    // Only chatgpt's tasks_ready endpoint was called (not gemini or google_ai_mode).
    expect(mocks.listReadyDataForSeoTasks).toHaveBeenCalledTimes(1);
    expect(mocks.listReadyDataForSeoTasks).toHaveBeenCalledWith(
      "/v3/ai_optimization/chat_gpt/llm_scraper/tasks_ready",
    );
    // Only our exact tag was bound; foreign tags were untouched.
    expect(mocks.bindProviderTaskId).toHaveBeenCalledTimes(1);
    expect(mocks.bindProviderTaskId).toHaveBeenCalledWith(
      row.id,
      "recovered-task-1",
    );
    // The recovered task was immediately fetched and imported in the same sweep.
    expect(mocks.getDataForSeoTask).toHaveBeenCalledTimes(1);
    expect(mocks.getDataForSeoTask).toHaveBeenCalledWith(
      "/v3/ai_optimization/chat_gpt/llm_scraper/task_get/advanced/recovered-task-1",
    );
    expect(mocks.claim).toHaveBeenCalledWith(
      row.id,
      expect.objectContaining({
        state: "done",
        mentioned: true,
        linked: true,
      }),
    );
    expect(summary).toMatchObject({
      recovered: 1,
      done: 1,
      failed: 0,
      timedOut: 0,
    });
  });

  it("isolates a tasks_ready failure for one engine so other engines still recover", async () => {
    const chatgptRow = pendingRow({
      id: 1,
      engine: "chatgpt",
      tag: "ai-visibility:run-1:20:chatgpt",
    });
    const geminiRow = pendingRow({
      id: 2,
      engine: "gemini",
      tag: "ai-visibility:run-1:20:gemini",
    });
    mocks.listPendingUnconfirmed.mockResolvedValue([chatgptRow, geminiRow]);
    mocks.listReadyDataForSeoTasks
      .mockRejectedValueOnce(new Error("transient 502"))
      .mockResolvedValueOnce([{ id: "gemini-task-9", tag: geminiRow.tag }]);

    const summary = await sweepAiVisibility(NOW);

    expect(mocks.listReadyDataForSeoTasks).toHaveBeenCalledTimes(2);
    expect(mocks.listReadyDataForSeoTasks).toHaveBeenNthCalledWith(
      1,
      "/v3/ai_optimization/chat_gpt/llm_scraper/tasks_ready",
    );
    expect(mocks.listReadyDataForSeoTasks).toHaveBeenNthCalledWith(
      2,
      "/v3/ai_optimization/gemini/llm_scraper/tasks_ready",
    );
    expect(mocks.bindProviderTaskId).toHaveBeenCalledTimes(1);
    expect(mocks.bindProviderTaskId).toHaveBeenCalledWith(2, "gemini-task-9");
    expect(summary.recovered).toBe(1);
  });

  it("does not count a row as recovered when bindProviderTaskId returns false", async () => {
    const row = pendingRow();
    mocks.listPendingUnconfirmed.mockResolvedValue([row]);
    mocks.listReadyDataForSeoTasks.mockResolvedValue([
      { id: "task-already-bound", tag: row.tag },
    ]);
    mocks.bindProviderTaskId.mockResolvedValue(false);

    const summary = await sweepAiVisibility(NOW);

    expect(mocks.bindProviderTaskId).toHaveBeenCalledWith(
      row.id,
      "task-already-bound",
    );
    expect(summary.recovered).toBe(0);
  });
});
