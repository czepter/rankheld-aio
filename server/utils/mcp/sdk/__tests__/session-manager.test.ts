import { describe, expect, it, vi } from "vitest";
import type { Redis } from "ioredis";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { EventStore } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  McpSessionManager,
  SessionNotFoundHere,
} from "../session-manager";

const fakeEventStore = {} as unknown as EventStore;

function fakeRedis(): Redis {
  const store = new Map<string, string>();
  return {
    async set(key: string, value: string) {
      store.set(key, value);
      return "OK";
    },
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async del(key: string) {
      return store.delete(key) ? 1 : 0;
    },
    async expire() {
      return 1;
    },
    _store: store,
  } as unknown as Redis;
}

function fakeServer(): McpServer {
  return { connect: vi.fn() } as unknown as McpServer;
}

const record = {
  principal: { kind: "admin", subject: "admin" } as const,
  ownerInstanceId: "inst-1",
  createdAt: 1,
  lastSeenAt: 1,
};

describe("McpSessionManager", () => {
  it("throws SessionNotFoundHere for an unknown session id", async () => {
    const mgr = new McpSessionManager({
      redis: fakeRedis(),
      keyPrefix: "mcp:admin-session:",
      ttlSeconds: 3600,
      instanceId: "inst-1",
      buildServer: () => fakeServer(),
      eventStore: fakeEventStore,
    });
    await expect(
      mgr.getOrCreateTransport("does-not-exist", null),
    ).rejects.toBeInstanceOf(SessionNotFoundHere);
  });

  it("persists and looks up a session record", async () => {
    const redis = fakeRedis();
    const mgr = new McpSessionManager({
      redis,
      keyPrefix: "mcp:admin-session:",
      ttlSeconds: 3600,
      instanceId: "inst-1",
      buildServer: () => fakeServer(),
      eventStore: fakeEventStore,
    });
    await mgr.persistRecord("sess-1", record); // helper exercised directly
    const looked = await mgr.lookupRecord("sess-1");
    expect(looked?.ownerInstanceId).toBe("inst-1");
  });

  it("passes the newly generated session id to buildServer for a new session", async () => {
    const buildServer = vi.fn(() => fakeServer());
    const mgr = new McpSessionManager({
      redis: fakeRedis(),
      keyPrefix: "mcp:admin-session:",
      ttlSeconds: 3600,
      instanceId: "inst-1",
      buildServer,
      eventStore: fakeEventStore,
    });
    const { sessionId } = await mgr.getOrCreateTransport(undefined, record);
    expect(buildServer).toHaveBeenCalledTimes(1);
    expect(buildServer).toHaveBeenCalledWith(record, sessionId);
    expect(sessionId).toEqual(expect.any(String));
    expect(sessionId.length).toBeGreaterThan(0);
  });
});
