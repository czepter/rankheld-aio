import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAdminMock = vi.fn(async () => undefined);
const pubsub = {
  subscribe: vi.fn(async (_channel: string, callback?: (err?: Error) => void) =>
    callback?.(),
  ),
  on: vi.fn(),
  disconnect: vi.fn(),
};
const redis = {
  duplicate: vi.fn(() => pubsub),
};

vi.mock("~~/server/utils/require-admin", () => ({
  requireAdmin: requireAdminMock,
}));

vi.mock("ioredis", () => ({
  // A `function`, not an arrow: production code calls `new Redis(...)`, and
  // vitest 4 invokes the mock implementation with `new` directly. Arrow
  // functions have no [[Construct]], so this threw
  // "() => redis is not a constructor" under vitest 4 while passing on 3.
  Redis: vi.fn(function () {
    return redis;
  }),
}));

vi.mock("h3", () => ({
  createError: (input: { statusCode: number; statusMessage?: string }) => {
    const error = new Error(input.statusMessage) as Error & {
      statusCode: number;
    };
    error.statusCode = input.statusCode;
    return error;
  },
  createEventStream: (event: ReturnType<typeof createSseEvent>) => ({
    close: vi.fn(),
    onClosed: vi.fn(),
    push: vi.fn(),
    send: vi.fn(async () => {
      event.node.res.setHeader("Content-Type", "text/event-stream");
      event._handled = true;
    }),
  }),
  defineEventHandler: (handler: unknown) => handler,
}));

function createSseEvent() {
  const req = new EventEmitter();
  const res = new EventEmitter() as EventEmitter & {
    getHeader: (name: string) => unknown;
    setHeader: ReturnType<typeof vi.fn>;
  };
  const headers = new Map<string, unknown>();

  res.setHeader = vi.fn((name: string, value: unknown) => {
    headers.set(name, value);
  });
  res.getHeader = (name: string) => headers.get(name);

  return {
    _handled: false,
    headers: new Headers(),
    node: { req, res },
  };
}

describe("GET /api/admin/worker-task-events/stream", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("requires admin and subscribes to worker task audit events", async () => {
    const { default: handler } =
      await import("../worker-task-events/stream.get");
    const event = createSseEvent();

    const result = await handler(event as never);

    expect(result).toBeUndefined();
    expect(event._handled).toBe(true);
    expect(requireAdminMock).toHaveBeenCalledTimes(1);
    expect(redis.duplicate).toHaveBeenCalledWith({ enableReadyCheck: false });
    expect(pubsub.subscribe).toHaveBeenCalledWith(
      "admin:worker-task-events",
      expect.any(Function),
    );
  });
});
