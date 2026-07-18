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
      status: "status",
      summary: "summary",
    },
  },
}));

vi.mock("drizzle-orm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("drizzle-orm")>();
  return {
    ...actual,
    desc: vi.fn((column) => ({ desc: column })),
    eq: vi.fn((column, value) => ({ eq: [column, value] })),
  };
});

describe("GET /api/admin/dataforseo/keywords/[id]/tasks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
    vi.stubGlobal("getRouterParam", () => "42");
    vi.stubGlobal("getQuery", () => ({ pageSize: "25" }));
    vi.stubGlobal(
      "createError",
      (options: unknown) => new Error(JSON.stringify(options)),
    );

    offsetMock.mockResolvedValue([
      {
        id: 7,
        createdAt: new Date("2026-06-05T08:00:00.000Z"),
        status: "success",
        summary: {
          serpKeywordId: 42,
          cost: 0.0015,
          resultCount: 10,
          providerTaskId: "abc-123",
        },
      },
    ]);
    limitMock.mockReturnValue({ offset: offsetMock });
    orderByMock.mockReturnValue({ limit: limitMock });
    whereMock.mockReturnValue({ orderBy: orderByMock });
    fromMock.mockReturnValue({ where: whereMock });
    selectMock.mockReturnValue({ from: fromMock });
  });

  it("requires admin and returns the paginated task audit log for one unit", async () => {
    const handler = (await import("../dataforseo/keywords/[id]/tasks.get"))
      .default;

    const result = await handler({
      headers: new Headers(),
      node: {
        req: { url: "/api/admin/dataforseo/keywords/42/tasks?pageSize=25" },
      },
    } as never);

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
    expect(whereMock).toHaveBeenCalledTimes(1);
    expect(limitMock).toHaveBeenCalledWith(25);
    expect(offsetMock).toHaveBeenCalledWith(0);
    expect(result).toEqual({
      rows: [
        {
          id: 7,
          createdAt: "2026-06-05T08:00:00.000Z",
          status: "success",
          cost: 0.0015,
          resultCount: 10,
          providerTaskId: "abc-123",
        },
      ],
      page: 1,
      pageSize: 25,
    });
  });

  it("throws a 400 error when id is not a finite number", async () => {
    vi.stubGlobal("getRouterParam", () => "not-a-number");

    const handler = (await import("../dataforseo/keywords/[id]/tasks.get"))
      .default;

    await expect(
      handler({
        headers: new Headers(),
        node: {
          req: {
            url: "/api/admin/dataforseo/keywords/not-a-number/tasks",
          },
        },
      } as never),
    ).rejects.toThrow();
  });
});
