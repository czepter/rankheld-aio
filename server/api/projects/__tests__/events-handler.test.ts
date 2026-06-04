import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const projectRows = [
    {
      id: 42,
      cuid: "project-sse",
      userId: "user-sse",
    },
  ];
  const execute = vi.fn(async () => projectRows);
  const limit = vi.fn(() => ({ execute }));
  const where = vi.fn(() => ({ limit }));
  const from = vi.fn(() => ({ where }));
  const select = vi.fn(() => ({ from }));

  const getSession = vi.fn(async () => ({
    user: {
      id: "user-sse",
    },
  }));

  const pubsub = {
    subscribe: vi.fn(
      async (_channel: string, callback?: (err?: Error) => void) => {
        callback?.();
      },
    ),
    on: vi.fn(),
    disconnect: vi.fn(),
  };
  const redis = {
    duplicate: vi.fn(() => pubsub),
  };

  return {
    execute,
    getSession,
    projectRows,
    pubsub,
    redis,
    select,
  };
});

vi.mock("#server/db", () => ({
  db: {
    select: mocks.select,
  },
}));

vi.mock("#server/utils/auth", () => ({
  auth: {
    api: {
      getSession: mocks.getSession,
    },
  },
}));

vi.mock("#server/utils/metrics", () => ({
  logSseEvent: vi.fn(),
  recordSseConnection: vi.fn(),
  recordSseDisconnect: vi.fn(),
}));

vi.mock("h3", () => ({
  createError: (input: { statusCode: number }) => {
    const error = new Error() as Error & { statusCode: number };
    error.statusCode = input.statusCode;
    return error;
  },
  createEventStream: (event: ReturnType<typeof createSseEvent>) => ({
    close: vi.fn(),
    onClosed: vi.fn(),
    push: vi.fn(),
    send: vi.fn(async () => {
      event.node.res.setHeader("Content-Type", "text/event-stream");
      event.node.res.setHeader(
        "Cache-Control",
        "private, no-cache, no-store, no-transform, must-revalidate, max-age=0",
      );
      event.node.res.setHeader("X-Accel-Buffering", "no");
      event.node.res.setHeader("Connection", "keep-alive");
      event._handled = true;
    }),
  }),
  defineEventHandler: (handler: unknown) => handler,
  getRouterParams: (event: ReturnType<typeof createSseEvent>) =>
    event.context.params,
  setHeader: (
    event: ReturnType<typeof createSseEvent>,
    name: string,
    value: unknown,
  ) => event.node.res.setHeader(name, value),
}));

vi.mock("ioredis", () => ({
  Redis: vi.fn(() => mocks.redis),
}));

function createSseEvent() {
  const req = new EventEmitter();
  const res = new EventEmitter() as EventEmitter & {
    closed: boolean;
    end: ReturnType<typeof vi.fn>;
    getHeader: (name: string) => unknown;
    getHeaders: () => Record<string, unknown>;
    setHeader: ReturnType<typeof vi.fn>;
    statusCode: number;
    statusMessage?: string;
    write: ReturnType<typeof vi.fn>;
  };
  const headers = new Map<string, unknown>();

  res.closed = false;
  res.statusCode = 200;
  res.setHeader = vi.fn((name: string, value: unknown) => {
    headers.set(name, value);
  });
  res.getHeader = (name: string) => headers.get(name);
  res.getHeaders = () => Object.fromEntries(headers);
  res.write = vi.fn();
  res.end = vi.fn(() => {
    res.closed = true;
  });

  return {
    _handled: false,
    context: {
      params: {
        cuid: "project-sse",
      },
    },
    headers: new Headers(),
    node: {
      req,
      res,
    },
  };
}

describe("GET /api/projects/[cuid]/events handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.projectRows.splice(0, mocks.projectRows.length, {
      id: 42,
      cuid: "project-sse",
      userId: "user-sse",
    });
  });

  it("keeps the response handled as an SSE stream instead of returning JSON", async () => {
    const { default: handler } = await import("../[cuid]/events.get");
    const event = createSseEvent();

    const result = await handler(event as never);

    expect(result).toBeUndefined();
    expect(event._handled).toBe(true);
    expect(event.node.res.getHeader("Content-Type")).toBe("text/event-stream");
    expect(mocks.redis.duplicate).toHaveBeenCalledWith({
      enableReadyCheck: false,
    });
    expect(mocks.pubsub.subscribe).toHaveBeenCalledWith(
      "projects:42:events",
      expect.any(Function),
    );
  });
});
