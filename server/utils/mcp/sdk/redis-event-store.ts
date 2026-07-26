import type { Redis } from "ioredis";
import type { EventStore } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";

type SendFn = (eventId: string, message: JSONRPCMessage) => Promise<void>;

/**
 * Redis-backed implementation of the MCP SDK's `EventStore` interface.
 *
 * Backs SSE resumability: when a client reconnects with a `Last-Event-ID`
 * header, the SDK calls `replayEventsAfter` to re-emit any buffered events
 * the client missed while disconnected.
 *
 * Event IDs are formatted as `${streamId}:${seq}` so a stream can be
 * recovered from an event ID alone (see `getStreamIdForEventId`), and
 * events for a stream are stored in a Redis hash keyed by sequence number
 * with a TTL so old streams are reaped automatically.
 */
export class RedisEventStore implements EventStore {
  private readonly redis: Redis;
  private readonly keyPrefix: string;
  private readonly ttlSeconds: number;

  constructor(
    redis: Redis,
    opts: { keyPrefix?: string; ttlSeconds?: number } = {},
  ) {
    this.redis = redis;
    this.keyPrefix = opts.keyPrefix ?? "mcp:events:";
    this.ttlSeconds = opts.ttlSeconds ?? 3600;
  }

  private streamKey(streamId: string) {
    return `${this.keyPrefix}${streamId}`;
  }
  private seqKey(streamId: string) {
    return `${this.keyPrefix}${streamId}:seq`;
  }
  private parse(eventId: string): { streamId: string; seq: number } {
    const idx = eventId.lastIndexOf(":");
    return {
      streamId: eventId.slice(0, idx),
      seq: Number(eventId.slice(idx + 1)),
    };
  }

  async storeEvent(streamId: string, message: JSONRPCMessage): Promise<string> {
    const seq = await this.redis.incr(this.seqKey(streamId));
    const eventId = `${streamId}:${seq}`;
    await this.redis.hset(
      this.streamKey(streamId),
      String(seq),
      JSON.stringify(message),
    );
    await this.redis.expire(this.streamKey(streamId), this.ttlSeconds);
    await this.redis.expire(this.seqKey(streamId), this.ttlSeconds);
    return eventId;
  }

  /**
   * Optional SDK hook: recovers the streamId encoded in an eventId without
   * touching Redis. The SDK uses this (when present) for conflict checking
   * before replay — i.e. to reject resumption if the stream already has an
   * active connection.
   */
  async getStreamIdForEventId(eventId: string): Promise<string | undefined> {
    const { streamId, seq } = this.parse(eventId);
    if (!streamId || Number.isNaN(seq)) return undefined;
    return streamId;
  }

  async replayEventsAfter(
    lastEventId: string,
    { send }: { send: SendFn },
  ): Promise<string> {
    const { streamId, seq: afterSeq } = this.parse(lastEventId);
    const all = await this.redis.hgetall(this.streamKey(streamId));
    const seqs = Object.keys(all)
      .map((s) => Number(s))
      .filter((s) => s > afterSeq)
      .sort((a, b) => a - b);
    for (const seq of seqs) {
      const raw = all[String(seq)];
      if (raw === undefined) continue;
      await send(`${streamId}:${seq}`, JSON.parse(raw));
    }
    return streamId;
  }
}

/** Convenience factory for callers that just need an `EventStore`. */
export function createRedisEventStore(
  redis: Redis,
  opts?: { keyPrefix?: string; ttlSeconds?: number },
): EventStore {
  return new RedisEventStore(redis, opts);
}
