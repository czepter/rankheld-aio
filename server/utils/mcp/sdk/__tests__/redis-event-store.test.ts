import { describe, expect, it } from "vitest";
import type { Redis } from "ioredis";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { RedisEventStore } from "../redis-event-store";

// Minimal in-memory fake of the ioredis methods the store uses.
function fakeRedis(): Redis {
  const hashes = new Map<string, Map<string, string>>();
  const seqs = new Map<string, number>();
  return {
    async incr(key: string) {
      const next = (seqs.get(key) ?? 0) + 1;
      seqs.set(key, next);
      return next;
    },
    async hset(key: string, field: string, value: string) {
      const h = hashes.get(key) ?? new Map();
      h.set(field, value);
      hashes.set(key, h);
      return 1;
    },
    async hgetall(key: string) {
      return Object.fromEntries(hashes.get(key) ?? new Map());
    },
    async expire() {
      return 1;
    },
  } as unknown as Redis;
}

describe("RedisEventStore", () => {
  it("stores events and replays those after a given id in order", async () => {
    const store = new RedisEventStore(fakeRedis(), { keyPrefix: "test:" });
    const id1 = await store.storeEvent("streamA", {
      jsonrpc: "2.0",
      id: 1,
      result: {},
    } as JSONRPCMessage);
    const id2 = await store.storeEvent("streamA", {
      jsonrpc: "2.0",
      id: 2,
      result: {},
    } as JSONRPCMessage);

    const sent: Array<{ eventId: string; message: JSONRPCMessage }> = [];
    const streamId = await store.replayEventsAfter(id1, {
      send: async (eventId, message) => {
        sent.push({ eventId, message });
      },
    });

    expect(streamId).toBe("streamA");
    expect(sent).toHaveLength(1);
    expect(sent[0].eventId).toBe(id2);
    expect(sent[0].message.id).toBe(2);
  });
});
