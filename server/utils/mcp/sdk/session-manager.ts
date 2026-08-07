import { randomUUID } from "node:crypto";
import type { Redis } from "ioredis";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  StreamableHTTPServerTransport,
  type EventStore,
} from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Principal } from "./principal";

export type McpSessionRecord = {
  principal: Principal;
  ownerInstanceId: string;
  createdAt: number;
  lastSeenAt: number;
};

export class SessionNotFoundHere extends Error {
  statusCode = 404 as const;
  constructor(message = "MCP session not found on this instance") {
    super(message);
    this.name = "SessionNotFoundHere";
  }
}

type Deps = {
  redis: Redis;
  keyPrefix: string;
  ttlSeconds: number;
  instanceId: string;
  buildServer: (record: McpSessionRecord, sessionId: string) => McpServer;
  eventStore: EventStore;
};

/**
 * Manages stateful MCP sessions across a fleet of instances.
 *
 * Each instance holds an in-process `Map` of live `StreamableHTTPServerTransport`
 * objects (transports are not serializable and cannot be shared across
 * processes). Session *records* (principal + ownership metadata) are mirrored
 * to Redis under `${keyPrefix}${sessionId}` with a sliding TTL so any instance
 * can answer "does this session exist, and who owns it".
 *
 * If a request for an existing session id lands on an instance that isn't
 * holding the live transport (mis-route, e.g. behind a non-sticky load
 * balancer, or after that instance restarted), `getOrCreateTransport` throws
 * `SessionNotFoundHere` (404) rather than silently fabricating a new session.
 */
export class McpSessionManager {
  private readonly transports = new Map<
    string,
    StreamableHTTPServerTransport
  >();
  constructor(private readonly deps: Deps) {}

  private key(id: string) {
    return `${this.deps.keyPrefix}${id}`;
  }

  async persistRecord(sessionId: string, record: McpSessionRecord) {
    await this.deps.redis.set(
      this.key(sessionId),
      JSON.stringify(record),
      "EX",
      this.deps.ttlSeconds,
    );
  }

  async lookupRecord(sessionId: string): Promise<McpSessionRecord | null> {
    const raw = await this.deps.redis.get(this.key(sessionId));
    return raw ? (JSON.parse(raw) as McpSessionRecord) : null;
  }

  async touch(sessionId: string) {
    const record = await this.lookupRecord(sessionId);
    if (!record) return;
    record.lastSeenAt = Date.now();
    await this.persistRecord(sessionId, record);
  }

  async close(sessionId: string) {
    const transport = this.transports.get(sessionId);
    if (transport) {
      await transport.close();
      this.transports.delete(sessionId);
    }
    await this.deps.redis.del(this.key(sessionId));
  }

  async getOrCreateTransport(
    sessionId: string | undefined,
    record: McpSessionRecord | null,
  ): Promise<{ transport: StreamableHTTPServerTransport; sessionId: string }> {
    if (sessionId) {
      const existing = this.transports.get(sessionId);
      if (existing) {
        await this.touch(sessionId);
        return { transport: existing, sessionId };
      }
      // Present in Redis but not here -> owned by another instance (sticky
      // miss), or absent entirely -> gone. Either way the client must
      // reinitialize; we never fabricate a session for an id we don't hold.
      throw new SessionNotFoundHere();
    }

    // New session: `record` carries the authenticated principal established
    // during `initialize`.
    if (!record) throw new SessionNotFoundHere();
    const newId = randomUUID();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => newId,
      eventStore: this.deps.eventStore,
      onsessioninitialized: async (id: string) => {
        this.transports.set(id, transport);
        await this.persistRecord(id, {
          ...record,
          ownerInstanceId: this.deps.instanceId,
          createdAt: Date.now(),
          lastSeenAt: Date.now(),
        });
      },
    });
    transport.onclose = () => {
      const id = transport.sessionId;
      if (id) this.transports.delete(id);
    };
    const server = this.deps.buildServer(record, newId);
    await server.connect(transport);
    return { transport, sessionId: newId };
  }
}
