/**
 * API keys on /api/mcp (RANKH-79): the same request handler, tool checks, audit
 * log and spend limit as OAuth, and a key limited to one project sees no other.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { mcpToolInvocations, user } from "#server/db/schema.postgres";
import { updateAccountTrackingSettings } from "#server/services/account/tracking-settings";
import {
  authenticateApiKey,
  createApiKey,
  revokeApiKey,
} from "#server/services/mcp/api-keys";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import {
  seedIsolationWorld,
  snapshotRows,
  type IsolationWorld,
} from "#server/test/mcp-isolation-matrix";
import { authenticateAdminMcpRequest } from "#server/utils/mcp/admin/auth";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import {
  McpSessionManager,
  type McpSessionRecord,
} from "#server/utils/mcp/sdk/session-manager";
import { buildUserMcpServer } from "#server/utils/mcp/user/build-user-server";
import {
  __setUserMcpManagerForTests,
  handleUserMcpRequest,
} from "#server/utils/mcp/user/session";

// No queues in this suite: only the rows matter.
vi.mock("#server/utils/serp-keyword-added", () => ({
  afterTrackedKeywordsAdded: async () => {},
}));

const tokenOptions = vi.hoisted(() => ({
  issuer: "https://rankheld.example.com",
  audience: "https://rankheld.example.com/api/mcp",
  secret: "isolation-matrix-secret-32-characters-x",
}));
vi.mock("#server/utils/mcp/oauth-runtime", () => ({
  getMcpTokenIssuerOptions: () => tokenOptions,
}));

describeIntegration("API keys on /api/mcp", () => {
  let world: IsolationWorld;
  let manager: McpSessionManager;
  const records = new Map<string, string>();

  beforeEach(async () => {
    world = await withCleanDb(seedIsolationWorld);
    records.clear();
    manager = new McpSessionManager({
      redis: {
        get: async (key: string) => records.get(key) ?? null,
        set: async (key: string, value: string) => records.set(key, value),
        del: async (key: string) => records.delete(key),
      } as never,
      keyPrefix: "test:",
      ttlSeconds: 60,
      instanceId: "test",
      eventStore: {} as never,
      buildServer: buildUserMcpServer,
    });
    __setUserMcpManagerForTests(manager);
    vi.stubGlobal("useRuntimeConfig", () => ({
      public: { betterAuthUrl: tokenOptions.issuer },
    }));
    vi.stubGlobal(
      "getHeader",
      (event: { headers: Record<string, string> }, name: string) =>
        event.headers[name],
    );
    vi.stubGlobal("readBody", async () => ({}));
    vi.stubGlobal(
      "setResponseStatus",
      (event: { status?: number }, code: number) => {
        event.status = code;
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const newKey = (
    projects: "all" | string[] = [world.A1.project],
    scopes = [
      "rankheld:project:read",
      "rankheld:analysis:read",
      "rankheld:keyword:write",
      "rankheld:context:write",
    ],
  ) => createApiKey(world.userA, { name: "k", scopes, projects });

  /** One POST through the route's handler. */
  async function send(token: string, sessionId?: string) {
    const getTransport = vi
      .spyOn(manager, "getOrCreateTransport")
      .mockResolvedValue({
        transport: { handleRequest: vi.fn() } as never,
        sessionId: "s",
      });
    const event = {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        ...(sessionId && { "mcp-session-id": sessionId }),
      } as Record<string, string>,
      node: { req: {}, res: {} },
      status: undefined as number | undefined,
    };
    try {
      await handleUserMcpRequest(event as never);
      const call = getTransport.mock.calls[0];
      return { status: event.status, served: Boolean(call), record: call?.[1] };
    } finally {
      getTransport.mockRestore();
    }
  }

  const refusal = (token: string, sessionId?: string) =>
    send(token, sessionId).then(
      () => {
        throw new Error("expected a refusal");
      },
      (error: Error & { statusCode?: number; headers?: object }) => ({
        statusCode: error.statusCode,
        message: error.message,
        headers: error.headers,
      }),
    );

  async function openSession(sessionId: string, record: McpSessionRecord) {
    await manager.persistRecord(sessionId, record);
  }

  it("opens a session carrying the key's scopes and project limit", async () => {
    const { key, apiKey } = await newKey();
    const result = await send(key);
    expect(result.served).toBe(true);
    expect(result.record?.principal).toEqual({
      kind: "user",
      userId: world.userA,
      clientId: `api-key:${apiKey.id}`,
      scopes: [
        "rankheld:project:read",
        "rankheld:analysis:read",
        "rankheld:context:write",
        "rankheld:keyword:write",
      ],
      projectCuids: [world.A1.project],
    });
  });

  it("answers 401 at once, and alike, for every unusable key", async () => {
    const unknown = await refusal(`rh_${"A".repeat(43)}`);
    expect(unknown).toMatchObject({
      statusCode: 401,
      message: "Invalid MCP bearer token",
    });
    // The same as for a broken OAuth token.
    expect(await refusal("not-a-jwt")).toEqual(unknown);

    const revoked = await newKey();
    const session = await send(revoked.key);
    await openSession("live", session.record!);
    expect((await send(revoked.key, "live")).served).toBe(true);
    await revokeApiKey(world.userA, revoked.apiKey.id);
    expect(await refusal(revoked.key, "live")).toEqual(unknown);
    expect(await refusal(revoked.key)).toEqual(unknown);

    const expired = await createApiKey(
      world.userA,
      {
        name: "old",
        scopes: ["rankheld:project:read"],
        projects: "all",
        expiresInDays: 1,
      },
      new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
    );
    expect(await refusal(expired.key)).toEqual(unknown);

    const banned = await newKey();
    await db
      .update(user)
      .set({ bannedAt: new Date() })
      .where(eq(user.id, world.userA));
    expect(await refusal(banned.key)).toEqual(unknown);
  });

  it("is not accepted by the admin MCP", async () => {
    const { key } = await newKey("all");
    await expect(
      authenticateAdminMcpRequest(`Bearer ${key}`, {
        store: createPostgresMcpOAuthStore(),
        tokenOptions,
        metadataUrl: "x",
        isActiveAdminUser: async () => true,
      }),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("cannot use another credential's session", async () => {
    const one = await newKey();
    const two = await newKey();
    await openSession("one", (await send(one.key)).record!);
    expect(await send(two.key, "one")).toMatchObject({
      served: false,
      status: 403,
    });
  });

  it("closes a session whose project limit no longer matches", async () => {
    const { key } = await newKey([world.A1.project, world.A2.project]);
    const { record } = await send(key);
    await openSession("stale", {
      ...record!,
      principal: {
        ...(record!.principal as Extract<
          McpSessionRecord["principal"],
          { kind: "user" }
        >),
        projectCuids: null,
      },
    });
    expect(await send(key, "stale")).toMatchObject({
      served: false,
      status: 404,
    });
  });

  /** A real client against the server a key's session gets. */
  async function connect(key: string, sessionId = "e2e") {
    const { record } = await send(key);
    const server = buildUserMcpServer(record!, sessionId);
    const client = new Client({ name: "key", version: "1.0.0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    return client;
  }

  const call = async (
    client: Client,
    name: string,
    args: Record<string, unknown> = {},
  ) => {
    const result = await client.callTool({ name, arguments: args });
    return {
      isError: Boolean(result.isError),
      text: (result.content as Array<{ text: string }>)[0]!.text,
      structured: result.structuredContent as Record<string, unknown>,
    };
  };

  it("limited to one project, never sees another by any route", async () => {
    const client = await connect((await newKey()).key);
    const hidden = [world.A2, world.B1].flatMap((tenant) => [
      tenant.project,
      tenant.name,
      tenant.rootUrl,
    ]);
    const nothingHidden = (value: unknown) => {
      for (const secret of hidden) {
        expect(JSON.stringify(value)).not.toContain(secret);
      }
    };

    for (const args of [{}, { limit: 1 }]) {
      const listed = await call(client, "rankheld_list_projects", args);
      expect(listed.text).toContain(world.A1.project);
      expect(listed.structured.nextCursor).toBeNull();
      nothingHidden(listed);
    }

    const { completion } = await client.complete({
      ref: { type: "ref/resource", uri: "project-context://{project_cuid}" },
      argument: { name: "project_cuid", value: "" },
    });
    expect(completion.values).toEqual([world.A1.project]);

    const read = (cuid: string) =>
      client.readResource({ uri: `project-context://${cuid}` }).then(
        (result) => JSON.stringify(result),
        (error: Error) => error.message,
      );
    expect(await read(world.A1.project)).toContain("Tenant A1 context");
    const outside = await read(world.A2.project);
    expect(outside).toContain("Project not found");
    expect(await read(world.B1.project)).toBe(outside);
    expect(await read("iso-project-does-not-exist")).toBe(outside);
  });

  it("lists nothing once its selected projects are gone", async () => {
    const { record } = await send((await newKey()).key);
    const principal = record!.principal as Extract<
      McpSessionRecord["principal"],
      { kind: "user" }
    >;
    const server = buildUserMcpServer(
      { ...record!, principal: { ...principal, projectCuids: [] } },
      "empty",
    );
    const client = new Client({ name: "key", version: "1.0.0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    expect(
      (await call(client, "rankheld_list_projects")).structured,
    ).toMatchObject({ projects: [], nextCursor: null });
  });

  it("binds a confirm token to the key it was issued to", async () => {
    const one = await connect((await newKey()).key, "same");
    const two = await connect((await newKey()).key, "same");
    const args = {
      project_cuid: world.A1.project,
      context_key: "k",
      content: "from key one",
    };
    const dryRun = await call(one, "rankheld_set_project_context", args);
    const confirmToken = dryRun.structured.confirmToken as string;

    const stolen = await call(two, "rankheld_set_project_context", {
      ...args,
      confirmToken,
    });
    expect(stolen.isError).toBe(true);
    expect(stolen.text).toMatch(/^Invalid or expired confirmToken/);
    expect(
      (
        await call(one, "rankheld_set_project_context", {
          ...args,
          confirmToken,
        })
      ).isError,
    ).toBe(false);
  });

  it("is held to the owner's SERP budget", async () => {
    await updateAccountTrackingSettings(world.userA, { monthlyBudgetUsd: 0 });
    const client = await connect((await newKey()).key);
    const args = { project_cuid: world.A1.project, keywords: ["over budget"] };
    const dryRun = await call(client, "rankheld_add_serp_keywords", args);
    const before = await snapshotRows();
    const result = await call(client, "rankheld_add_serp_keywords", {
      ...args,
      confirmToken: dryRun.structured.confirmToken,
    });
    expect(result.isError).toBe(true);
    expect(await snapshotRows()).toEqual(before);
  });

  it("writes the same audit log, naming the key", async () => {
    const { key, apiKey } = await newKey();
    const client = await connect(key);
    await call(client, "rankheld_list_projects");
    await call(client, "rankheld_list_sync_events", {
      project_cuid: world.A2.project,
    });

    const rows = await db
      .select()
      .from(mcpToolInvocations)
      .orderBy(mcpToolInvocations.id);
    expect(rows.map((row) => [row.toolName, row.status])).toEqual([
      ["rankheld_list_projects", "ok"],
      ["rankheld_list_sync_events", "error"],
    ]);
    expect(new Set(rows.map((row) => row.clientId))).toEqual(
      new Set([`api-key:${apiKey.id}`]),
    );
    expect(JSON.stringify(rows)).not.toContain(key.slice(3));
    expect(await authenticateApiKey(key)).not.toBeNull();
  });
});
