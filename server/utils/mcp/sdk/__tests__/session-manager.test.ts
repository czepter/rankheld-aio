import { describe, expect, it, vi } from "vitest";
import {
  McpSessionManager,
  SessionNotFoundHere,
} from "../session-manager";

function fakeRedis() {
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
  } as any;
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
      buildServer: () => ({ connect: vi.fn() }) as any,
      eventStore: {} as any,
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
      buildServer: () => ({ connect: vi.fn() }) as any,
      eventStore: {} as any,
    });
    await mgr.persistRecord("sess-1", record); // helper exercised directly
    const looked = await mgr.lookupRecord("sess-1");
    expect(looked?.ownerInstanceId).toBe("inst-1");
  });
});
