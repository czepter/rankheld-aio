import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAdminMock = vi.fn(async () => undefined);
const orderByMock = vi.fn();
const limitMock = vi.fn();
const offsetMock = vi.fn();
const whereMock = vi.fn();
const fromMock = vi.fn();
const selectMock = vi.fn();

vi.mock("~~/server/utils/require-admin", () => ({
  requireAdmin: requireAdminMock,
}));

vi.mock("~~/server/db", () => ({
  db: {
    select: selectMock,
  },
  schema: {
    workerTaskEvents: {
      id: "id",
      createdAt: "createdAt",
      source: "source",
      eventType: "eventType",
      taskName: "taskName",
      queueName: "queueName",
      jobId: "jobId",
      cronExpression: "cronExpression",
      triggeredBy: "triggeredBy",
      projectId: "projectId",
      projectGscPropertyId: "projectGscPropertyId",
      pageId: "pageId",
      status: "status",
      durationMs: "durationMs",
      attempts: "attempts",
      summary: "summary",
      errorMessage: "errorMessage",
    },
  },
}));

vi.mock("drizzle-orm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("drizzle-orm")>();
  return {
    ...actual,
    desc: vi.fn((column) => ({ desc: column })),
    eq: vi.fn((column, value) => ({ eq: [column, value] })),
    and: vi.fn((...clauses) => ({ and: clauses })),
  };
});

describe("GET /api/admin/worker-task-events", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
    vi.stubGlobal("getQuery", () => ({ pageSize: "25" }));

    offsetMock.mockResolvedValue([
      {
        id: 7,
        createdAt: new Date("2026-06-05T08:00:00.000Z"),
        source: "queue",
        eventType: "completed",
        taskName: "page-status-check",
        queueName: "page-status-check",
        jobId: "page-status-check-10",
        cronExpression: null,
        triggeredBy: "daily-cron",
        projectId: 1,
        projectGscPropertyId: null,
        pageId: 10,
        status: "success",
        durationMs: 120,
        attempts: 1,
        summary: { statusCode: 200 },
        errorMessage: null,
      },
    ]);
    limitMock.mockReturnValue({ offset: offsetMock });
    orderByMock.mockReturnValue({ limit: limitMock });
    whereMock.mockReturnValue({ orderBy: orderByMock });
    fromMock.mockReturnValue({ where: whereMock, orderBy: orderByMock });
    selectMock.mockReturnValue({ from: fromMock });
  });

  it("requires admin and returns normalized audit events", async () => {
    const handler = (await import("../worker-task-events.get")).default;

    const result = await handler({
      headers: new Headers(),
      node: { req: { url: "/api/admin/worker-task-events?pageSize=25" } },
    } as never);

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
    expect(limitMock).toHaveBeenCalledWith(25);
    expect(offsetMock).toHaveBeenCalledWith(0);
    expect(result).toEqual({
      rows: [
        {
          id: 7,
          createdAt: "2026-06-05T08:00:00.000Z",
          source: "queue",
          eventType: "completed",
          taskName: "page-status-check",
          queueName: "page-status-check",
          jobId: "page-status-check-10",
          cronExpression: null,
          triggeredBy: "daily-cron",
          projectId: 1,
          projectGscPropertyId: null,
          pageId: 10,
          status: "success",
          durationMs: 120,
          attempts: 1,
          summary: { statusCode: 200 },
          errorMessage: null,
        },
      ],
      page: 1,
      pageSize: 25,
    });
  });
});
