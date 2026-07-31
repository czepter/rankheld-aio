// This test freezes server/api/projects/[cuid]/events.get.ts's current
// behavior exactly as it behaves today: a Redis-backed SSE stream, not a
// request/response endpoint. Sub-project 5 moves only its project-ownership
// lookup onto the service layer; the subscribe/unsubscribe lifecycle,
// heartbeat and cleanup-on-disconnect are untouched, and this test is the
// gate that move must reproduce byte-for-byte.
//
// ioredis is mocked (no real pub/sub round trip) — same convention as
// server/utils/__tests__/events.itest.ts — so the "message" handler the
// endpoint registers on its pubsub duplicate can be invoked directly to
// simulate a published event, and disconnect/cleanup can be asserted
// deterministically. #server/utils/metrics is mocked so SSE connect/
// disconnect bookkeeping doesn't depend on a real Redis round trip either.
// h3's createEventStream is mocked to capture pushed frames instead of
// writing to a real HTTP response — every other h3 export used by the
// handler (createError, defineEventHandler, getRouterParams) is the real
// implementation.

import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { createProgressEvent } from "#server/services/events/project-events";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

vi.mock("#server/utils/metrics", () => ({
  recordSseConnection: vi.fn(),
  recordSseDisconnect: vi.fn(),
  logSseEvent: vi.fn(),
}));

const fakeEventStream = {
  pushed: [] as Array<{ event?: string; data: string }>,
  closedHandlers: [] as Array<() => void | Promise<void>>,
};

vi.mock("h3", async (importOriginal) => {
  const actual = await importOriginal<typeof import("h3")>();
  return {
    ...actual,
    createEventStream: vi.fn(() => ({
      push: vi.fn(async (frame: { event?: string; data: string }) => {
        fakeEventStream.pushed.push(frame);
      }),
      onClosed: vi.fn((fn: () => void | Promise<void>) => {
        fakeEventStream.closedHandlers.push(fn);
      }),
      close: vi.fn(async () => {
        for (const fn of fakeEventStream.closedHandlers) await fn();
      }),
      send: vi.fn(() => undefined),
    })),
  };
});

type FakePubsub = {
  subscribe: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  messageHandler?: (channel: string, message: string) => void;
};

const fakePubsub: FakePubsub = {
  subscribe: vi.fn(async (_channel: string, cb?: (err?: Error) => void) => {
    cb?.();
  }),
  on: vi.fn((event: string, handler: (...args: never[]) => void) => {
    if (event === "message") {
      fakePubsub.messageHandler = handler as never;
    }
  }),
  disconnect: vi.fn(),
};

vi.mock("ioredis", () => ({
  // A `function`, not an arrow: production code calls `new Redis(...)`, and
  // vitest 4 invokes the mock implementation with `new` directly. Arrow
  // functions have no [[Construct]], so an arrow throws "is not a constructor".
  Redis: vi.fn(function () {
    return {
      duplicate: vi.fn(() => fakePubsub),
    };
  }),
}));

async function mockSession(userId: string | null) {
  const { auth } = (await import("#server/utils/auth")) as {
    auth: { api: { getSession: (...args: unknown[]) => unknown } };
  };
  (
    auth.api.getSession as unknown as {
      mockResolvedValue: (value: unknown) => void;
    }
  ).mockResolvedValue(userId ? { user: { id: userId } } : null);
}

describeIntegration("GET /api/projects/:cuid/events characterization", () => {
  let handler: typeof import("#server/api/projects/[cuid]/events.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/projects/[cuid]/events.get")).default;
  });

  beforeEach(() => {
    fakeEventStream.pushed = [];
    fakeEventStream.closedHandlers = [];
    fakePubsub.messageHandler = undefined;
    vi.clearAllMocks();
  });

  it("subscribes to the project's own channel and forwards a published event", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "sse-owner" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "sse-project",
      });

      await mockSession(owner.id);
      await callEndpoint(handler, { params: { cuid: project.cuid } });

      expect(fakePubsub.subscribe).toHaveBeenCalledWith(
        `projects:${project.id}:events`,
        expect.any(Function),
      );

      // The "connected" frame is pushed unconditionally on setup.
      await new Promise((resolve) => setImmediate(resolve));
      expect(fakeEventStream.pushed).toContainEqual({
        event: "connected",
        data: "{}",
      });

      // Simulate a seeded change publishing an event on this project's
      // channel — the endpoint's own "message" listener, not a direct
      // call into the stream.
      const seeded = createProgressEvent("gsc-backfill daily", 25, 90, "daily");
      fakePubsub.messageHandler?.(
        `projects:${project.id}:events`,
        JSON.stringify(seeded),
      );

      expect(fakeEventStream.pushed).toContainEqual({
        data: JSON.stringify(seeded),
      });
    });
  });

  it("ignores a message published on a different project's channel", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "sse-owner-2" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "sse-project-2",
      });

      await mockSession(owner.id);
      await callEndpoint(handler, { params: { cuid: project.cuid } });
      await new Promise((resolve) => setImmediate(resolve));
      const pushedBeforeStray = fakeEventStream.pushed.length;

      const stray = createProgressEvent("unrelated", 1, 1);
      fakePubsub.messageHandler?.(
        "projects:999999:events",
        JSON.stringify(stray),
      );

      expect(fakeEventStream.pushed).toHaveLength(pushedBeforeStray);
    });
  });

  it("disconnects the pubsub duplicate on stream close", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "sse-owner-3" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "sse-project-3",
      });

      await mockSession(owner.id);
      await callEndpoint(handler, { params: { cuid: project.cuid } });

      expect(fakeEventStream.closedHandlers.length).toBeGreaterThan(0);
      for (const fn of fakeEventStream.closedHandlers) await fn();

      expect(fakePubsub.disconnect).toHaveBeenCalledTimes(1);
    });
  });

  it("returns 401 when unauthenticated, before any subscribe", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "sse-owner-401" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "sse-project-401",
      });

      await mockSession(null);

      await expect(
        callEndpoint(handler, { params: { cuid: project.cuid } }),
      ).rejects.toMatchObject({ statusCode: 401 });
      expect(fakePubsub.subscribe).not.toHaveBeenCalled();
    });
  });

  it("returns 404 for a project owned by a different user (non-vacuous: it still exists)", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser({ id: "sse-owner-404" });
      const intruder = await makeUser({ id: "sse-intruder" });
      const project = await makeProject({
        userId: owner.id,
        cuid: "sse-project-404",
      });

      await mockSession(intruder.id);

      await expect(
        callEndpoint(handler, { params: { cuid: project.cuid } }),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(fakePubsub.subscribe).not.toHaveBeenCalled();
    });
  });
});
