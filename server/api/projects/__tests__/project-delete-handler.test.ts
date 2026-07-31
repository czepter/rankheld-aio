import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  deleteProjectForUser: vi.fn(),
  getSession: vi.fn(),
}));

vi.mock("#server/utils/auth", () => ({
  auth: {
    api: {
      getSession: mocks.getSession,
    },
  },
}));

vi.mock("#server/services/projects/delete", () => ({
  deleteProjectForUser: mocks.deleteProjectForUser,
}));

vi.mock("h3", () => ({
  createError: (input: { message?: string; statusCode: number }) =>
    Object.assign(new Error(input.message), input),
  defineEventHandler: (handler: unknown) => handler,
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
  };
}

describe("DELETE /api/projects/[cuid] handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSession.mockResolvedValue({ user: { id: "user-id" } });
    mocks.deleteProjectForUser.mockResolvedValue({
      deleted: true,
      deletedConnections: 1,
    });
  });

  it("rejects unauthenticated requests", async () => {
    mocks.getSession.mockResolvedValue(null);
    const { default: handler } = await import("../[cuid]/index.delete");

    await expect(handler(createEvent() as never)).rejects.toMatchObject({
      statusCode: 401,
    });
    expect(mocks.deleteProjectForUser).not.toHaveBeenCalled();
  });

  it("deletes the routed project for the authenticated user", async () => {
    const { default: handler } = await import("../[cuid]/index.delete");

    const result = await handler(createEvent() as never);

    expect(result).toEqual({ deleted: true, deletedConnections: 1 });
    expect(mocks.deleteProjectForUser).toHaveBeenCalledWith({
      projectCuid: "project-cuid",
      userId: "user-id",
    });
  });

  it("propagates the project-not-found error without another lookup", async () => {
    mocks.deleteProjectForUser.mockRejectedValue(
      Object.assign(new Error("Project not found"), { statusCode: 404 }),
    );
    const { default: handler } = await import("../[cuid]/index.delete");

    await expect(handler(createEvent() as never)).rejects.toMatchObject({
      message: "Project not found",
      statusCode: 404,
    });
    expect(mocks.deleteProjectForUser).toHaveBeenCalledTimes(1);
  });
});
