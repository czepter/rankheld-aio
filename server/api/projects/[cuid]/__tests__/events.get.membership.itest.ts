// The stream of a person who loses project access closes at once (RANKH-81
// 2a): a control message on the project channel, never forwarded.

import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";
import {
  makeProject,
  makeProjectMember,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import {
  createProgressEvent,
  MEMBERSHIP_REVOKED,
} from "#server/services/events/project-events";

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

describeIntegration(
  "GET /api/projects/:cuid/events membership revocation",
  () => {
    let handler: typeof import("#server/api/projects/[cuid]/events.get").default;

    beforeAll(async () => {
      handler = (await import("#server/api/projects/[cuid]/events.get"))
        .default;
    });

    beforeEach(() => {
      fakeEventStream.pushed = [];
      fakeEventStream.closedHandlers = [];
      fakePubsub.messageHandler = undefined;
      vi.clearAllMocks();
    });

    async function openAs(userId: string, cuid: string) {
      await mockSession(userId);
      await callEndpoint(handler, { params: { cuid } });
      await new Promise((resolve) => setImmediate(resolve));
    }

    it("closes the stream of the person who lost access and forwards nothing", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "sse-rev-owner" });
        const guest = await makeUser({ id: "sse-rev-guest" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "sse-rev",
        });
        await makeProjectMember({
          projectId: project.id,
          userId: guest.id,
          role: "viewer",
        });

        await openAs(guest.id, project.cuid);
        const before = fakeEventStream.pushed.length;
        fakePubsub.messageHandler?.(
          `projects:${project.id}:events`,
          JSON.stringify({ type: MEMBERSHIP_REVOKED, userId: guest.id }),
        );
        await new Promise((resolve) => setImmediate(resolve));

        expect(fakePubsub.disconnect).toHaveBeenCalledTimes(1);
        expect(fakeEventStream.pushed).toHaveLength(before);
      });
    });

    it("keeps the streams of everybody else open and still does not forward the message", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "sse-rev-owner-2" });
        const project = await makeProject({
          userId: owner.id,
          cuid: "sse-rev-2",
        });

        await openAs(owner.id, project.cuid);
        const before = fakeEventStream.pushed.length;
        fakePubsub.messageHandler?.(
          `projects:${project.id}:events`,
          JSON.stringify({ type: MEMBERSHIP_REVOKED, userId: "somebody-else" }),
        );
        await new Promise((resolve) => setImmediate(resolve));

        expect(fakePubsub.disconnect).not.toHaveBeenCalled();
        expect(fakeEventStream.pushed).toHaveLength(before);

        // Still alive: a normal event goes through afterwards.
        const next = createProgressEvent("after", 5, 5);
        fakePubsub.messageHandler?.(
          `projects:${project.id}:events`,
          JSON.stringify(next),
        );
        expect(fakeEventStream.pushed).toContainEqual({
          data: JSON.stringify(next),
        });
      });
    });
  },
);
