import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(async () => ({ id: 17 })),
  getSession: vi.fn(async () => ({ user: { id: "test-user" } })),
  listProjectSyncEvents: vi.fn(async () => ({
    items: [],
    nextCursor: null,
  })),
}));

vi.mock("#server/utils/auth", () => ({
  auth: {
    api: {
      getSession: mocks.getSession,
    },
  },
}));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));

vi.mock("#server/services/gsc/sync-overview", () => ({
  listProjectSyncEvents: mocks.listProjectSyncEvents,
}));

vi.mock("h3", () => ({
  createError: (input: { statusCode: number }) => {
    const error = new Error() as Error & { statusCode: number };
    error.statusCode = input.statusCode;
    return error;
  },
  defineEventHandler: (handler: unknown) => handler,
  getQuery: (event: ReturnType<typeof createEvent>) => event.query,
  getRouterParams: (event: ReturnType<typeof createEvent>) =>
    event.context.params,
}));

function createEvent() {
  return {
    context: {
      params: {
        cuid: "project-cuid",
      },
    },
    headers: new Headers(),
    query: {
      cursor: "42",
      limit: "200",
    },
  };
}

describe("GET /api/projects/[cuid]/syncs/events handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("passes project scope, cursor, and capped limit to event pagination", async () => {
    const { default: handler } = await import("../[cuid]/syncs/events.get");

    const result = await handler(createEvent() as never);

    expect(result).toEqual({ items: [], nextCursor: null });
    expect(mocks.requireProjectAccess).toHaveBeenCalledWith(
      "test-user",
      "project-cuid",
      "project.read",
    );
    expect(mocks.listProjectSyncEvents).toHaveBeenCalledWith({
      projectId: 17,
      cursor: 42,
      limit: 100,
    });
  });
});
