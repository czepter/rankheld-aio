/**
 * Tenant isolation matrix of the user MCP (RANKH-78). The per-tool blocks are
 * generated from the registry (server/test/mcp-isolation-matrix.ts); the
 * resource template, the prompts, the confirm token and stale session scopes
 * are covered below through a real client.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { describeIntegration, withCleanDb } from "#server/test/harness";
import {
  ISOLATION_SECRET,
  runIsolationMatrix,
  seedIsolationWorld,
  snapshotRows,
  type IsolationWorld,
} from "#server/test/mcp-isolation-matrix";
import { MCP_SCOPES, type McpScope } from "#server/utils/mcp/metadata";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import {
  McpSessionManager,
  type McpSessionRecord,
} from "#server/utils/mcp/sdk/session-manager";
import { signMcpAccessToken } from "#server/utils/mcp/token";
import { buildUserMcpServer } from "#server/utils/mcp/user/build-user-server";
import {
  __setUserMcpManagerForTests,
  handleUserMcpRequest,
} from "#server/utils/mcp/user/session";

const handlerCalls = vi.hoisted(() => [] as string[]);

// The real handlers, with each call recorded.
vi.mock("#server/utils/mcp/tools/handlers", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("#server/utils/mcp/tools/handlers")>();
  return {
    createRankheldMcpToolHandlers: () =>
      Object.fromEntries(
        Object.entries(original.createRankheldMcpToolHandlers()).map(
          ([name, handler]) => [
            name,
            (args: never) => {
              handlerCalls.push(name);
              return (handler as (a: never) => unknown)(args);
            },
          ],
        ),
      ),
  };
});

// The live PAA lookup is billed: never call the provider from a test.
vi.mock("#server/workers/lib/serp/dataforseo", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("#server/workers/lib/serp/dataforseo")
    >();
  class OfflineProvider extends original.DataForSeoSerpProvider {
    override async fetchPaaLive() {
      return { tasks: [{ status_code: 20000, result: [] }] };
    }
  }
  return { ...original, DataForSeoSerpProvider: OfflineProvider };
});

// No queues in this suite: only the rows matter.
vi.mock("#server/utils/serp-keyword-added", () => ({
  afterTrackedKeywordsAdded: async () => {},
}));

// A started page comparison enqueues a job and checks its addresses (DNS):
// neither may happen here, only the rows matter.
vi.mock("#server/workers/queues", () => ({
  queues: {
    pageComparison: {
      add: async () => undefined,
      getJob: async () => null,
    },
  },
}));
vi.mock("#server/infra/outbound/url-policy", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("#server/infra/outbound/url-policy")>();
  return {
    ...original,
    checkUrl: async (url: string, ...rest: unknown[]) =>
      new URL(url).hostname.endsWith(".example")
        ? { url: new URL(url), address: "93.184.216.34" }
        : (original.checkUrl as (...args: unknown[]) => unknown)(url, ...rest),
  };
});

const tokenOptions = vi.hoisted(() => ({
  issuer: "https://rankheld.example.com",
  audience: "https://rankheld.example.com/api/mcp",
  secret: "isolation-matrix-secret-32-characters-x",
}));
vi.mock("#server/utils/mcp/oauth-runtime", () => ({
  getMcpTokenIssuerOptions: () => tokenOptions,
}));

runIsolationMatrix(
  (world, scopes) => ({
    kind: "user",
    userId: world.userA,
    clientId: "iso-client-a",
    scopes,
  }),
  { handlerCalls },
);

const ALL_SCOPES = [...MCP_SCOPES];

async function connect(args: {
  userId: string;
  clientId: string;
  sessionId: string;
  scopes?: string[];
}) {
  const server = buildUserMcpServer(
    {
      principal: {
        kind: "user",
        userId: args.userId,
        clientId: args.clientId,
        scopes: args.scopes ?? ALL_SCOPES,
      },
      ownerInstanceId: "test",
      createdAt: 0,
      lastSeenAt: 0,
    },
    args.sessionId,
  );
  const client = new Client({ name: "isolation", version: "1.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return client;
}

async function rejection(promise: Promise<unknown>) {
  const error = await promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (reason: Error & { code?: number }) => reason,
  );
  return { message: error.message, code: error.code };
}

beforeEach(() => {
  vi.stubGlobal("useRuntimeConfig", () => ({
    public: { betterAuthUrl: tokenOptions.issuer },
  }));
  handlerCalls.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describeIntegration("tenant isolation: resource template", () => {
  let world: IsolationWorld;
  beforeAll(async () => {
    world = await withCleanDb(seedIsolationWorld);
  });

  const asA = (scopes?: string[]) =>
    connect({
      userId: world.userA,
      clientId: "iso-client-a",
      sessionId: "iso-resource",
      scopes,
    });
  const uri = (cuid: string) => `project-context://${cuid}`;
  const complete = (client: Client) =>
    client.complete({
      ref: { type: "ref/resource", uri: "project-context://{project_cuid}" },
      argument: { name: "project_cuid", value: "" },
    });

  it("reads the own project", async () => {
    const client = await asA();
    const result = await client.readResource({ uri: uri(world.A1.project) });
    expect(JSON.stringify(result)).toContain("Tenant A1 context");
  });

  it("refuses a foreign project exactly like an unknown one", async () => {
    const client = await asA();
    const foreign = await rejection(
      client.readResource({ uri: uri(world.B1.project) }),
    );
    expect(foreign.message).toContain("Project not found");
    expect(
      await rejection(
        client.readResource({ uri: uri("iso-project-does-not-exist") }),
      ),
    ).toEqual(foreign);
    expect(handlerCalls).toEqual([]);
  });

  it("never completes another tenant's project", async () => {
    const { completion } = await complete(await asA());
    expect(completion.values).toEqual([world.A1.project, world.A2.project]);
  });

  it("needs rankheld:project:read to read and to complete", async () => {
    const client = await asA(
      ALL_SCOPES.filter((scope) => scope !== "rankheld:project:read"),
    );
    expect(
      (await rejection(client.readResource({ uri: uri(world.A1.project) })))
        .message,
    ).toContain("Missing required scope: rankheld:project:read");
    expect((await complete(client)).completion.values).toEqual([]);
    expect(handlerCalls).toEqual([]);
  });
});

describeIntegration("tenant isolation: prompts", () => {
  let world: IsolationWorld;
  beforeAll(async () => {
    world = await withCleanDb(seedIsolationWorld);
  });

  it("render a foreign project from their arguments alone", async () => {
    const client = await connect({
      userId: world.userA,
      clientId: "iso-client-a",
      sessionId: "iso-prompts",
    });
    const { prompts } = await client.listPrompts();
    expect(prompts.length).toBeGreaterThan(0);

    for (const prompt of prompts) {
      const values: Record<string, string> = {
        project_cuid: world.B1.project,
        from: "2026-07-01",
        to: "2026-07-14",
      };
      const args = Object.fromEntries(
        (prompt.arguments ?? []).map(({ name }) => {
          expect(values[name], `${prompt.name}: ${name}`).toBeDefined();
          return [name, values[name]!];
        }),
      );
      const text = JSON.stringify(
        await client.getPrompt({ name: prompt.name, arguments: args }),
      );
      expect(text).toContain(world.B1.project);
      for (const secret of [
        world.B1.name,
        world.B1.rootUrl,
        ...Object.values(world.B1.children),
      ]) {
        expect(text).not.toContain(secret);
      }
    }
    expect(handlerCalls).toEqual([]);
  });
});

describeIntegration("tenant isolation: confirm token", () => {
  let world: IsolationWorld;
  let a: Client;
  let b: Client;

  beforeEach(async () => {
    world = await withCleanDb(seedIsolationWorld);
    a = await connect({
      userId: world.userA,
      clientId: "iso-client-a",
      sessionId: "iso-session-a",
    });
    b = await connect({
      userId: world.userB,
      clientId: "iso-client-b",
      sessionId: "iso-session-b",
    });
  });

  const call = async (
    client: Client,
    name: string,
    args: Record<string, unknown>,
  ) => {
    const result = await client.callTool({ name, arguments: args });
    return {
      isError: Boolean(result.isError),
      text: (result.content as Array<{ text: string }>)[0]!.text,
      structured: result.structuredContent as Record<string, unknown>,
    };
  };

  const ADD = "rankheld_add_own_profiles";
  const input = (project: string) => ({
    project_cuid: project,
    urls: ["instagram.com/isolation-probe"],
  });

  it("only confirms the call it was issued for", async () => {
    const dryRun = await call(a, ADD, input(world.A1.project));
    const confirmToken = dryRun.structured.confirmToken as string;
    expect(confirmToken).toEqual(expect.any(String));
    const before = await snapshotRows();
    const invalidToken = /^Invalid or expired confirmToken/;

    // Another user, same arguments, in their own session.
    const asB = await call(b, ADD, {
      ...input(world.A1.project),
      confirmToken,
    });
    expect(asB).toMatchObject({ isError: true, text: "Project not found" });
    // A foreign project, and another project of the same user.
    expect(
      await call(a, ADD, { ...input(world.B1.project), confirmToken }),
    ).toMatchObject({ isError: true, text: "Project not found" });
    for (const refused of [
      await call(a, ADD, { ...input(world.A2.project), confirmToken }),
      // Another tool with the same argument shape.
      await call(a, "rankheld_remove_own_profiles", {
        ...input(world.A1.project),
        confirmToken,
      }),
      // One changed argument.
      await call(a, ADD, {
        project_cuid: world.A1.project,
        urls: ["instagram.com/someone-else"],
        confirmToken,
      }),
    ]) {
      expect(refused.isError).toBe(true);
      expect(refused.text).toMatch(invalidToken);
    }
    expect(await snapshotRows()).toEqual(before);

    const confirmed = await call(a, ADD, {
      ...input(world.A1.project),
      confirmToken,
    });
    expect(confirmed.isError).toBe(false);
    expect(confirmed.structured).toMatchObject({ status: "ok" });
  });

  it("gives no token to a read-only caller", async () => {
    const readOnly = await connect({
      userId: world.userA,
      clientId: "iso-client-a",
      sessionId: "iso-read-only",
      scopes: ["rankheld:project:read"],
    });
    const result = await call(readOnly, "rankheld_create_annotation", {
      project_cuid: world.A1.project,
      date: "2026-07-10",
      note: "probe",
    });
    expect(result).toMatchObject({
      isError: true,
      text: "Missing required scope: rankheld:annotation:write",
    });
    expect(result.structured).toBeUndefined();
  });

  it("rejects rankheld_update_annotation without project_cuid", async () => {
    const before = await snapshotRows();
    const result = await call(a, "rankheld_update_annotation", {
      annotation_cuid: world.A1.children.annotation,
      note: "probe",
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("project_cuid");
    expect(await snapshotRows()).toEqual(before);
  });
});

describeIntegration("tenant isolation: stale session scopes", () => {
  const clientId = "iso-oauth-client";
  const userId = "iso-user-a";
  const records = new Map<string, string>();
  let manager: McpSessionManager;

  beforeEach(async () => {
    await withCleanDb(seedIsolationWorld);
    records.clear();
    await createPostgresMcpOAuthStore().createClient({
      clientId,
      clientSecretHash: null,
      clientName: "Isolation",
      verifiedOrigin: null,
      redirectUris: ["http://localhost:5555/callback"],
      grantTypes: ["authorization_code", "refresh_token"],
      responseTypes: ["code"],
      scope: ALL_SCOPES.join(" "),
      tokenEndpointAuthMethod: "none",
      createdByUserId: null,
    });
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

  const consent = (scopes: string[]) =>
    createPostgresMcpOAuthStore().createConsent({
      clientId,
      userId,
      resource: tokenOptions.audience,
      scope: scopes.join(" "),
    });

  async function send(tokenScopes: McpScope[]) {
    const token = await signMcpAccessToken(
      {
        issuer: tokenOptions.issuer,
        subject: userId,
        audience: tokenOptions.audience,
        scopes: tokenScopes,
        clientId,
        tokenId: "iso-token",
        expiresInSeconds: 60,
      },
      ISOLATION_SECRET,
    );
    const getTransport = vi
      .spyOn(manager, "getOrCreateTransport")
      .mockResolvedValue({
        transport: { handleRequest: vi.fn() } as never,
        sessionId: "iso-stale",
      });
    const event = {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "mcp-session-id": "iso-stale",
      },
      node: { req: {}, res: {} },
      status: undefined as number | undefined,
    };
    await handleUserMcpRequest(event as never);
    const served = getTransport.mock.calls.length > 0;
    getTransport.mockRestore();
    return { served, status: event.status };
  }

  async function openSession(scopes: string[]) {
    const record: McpSessionRecord = {
      principal: { kind: "user", userId, clientId, scopes },
      ownerInstanceId: "test",
      createdAt: 0,
      lastSeenAt: 0,
    };
    await manager.persistRecord("iso-stale", record);
  }

  const before: McpScope[] = [
    "rankheld:project:read",
    "rankheld:annotation:write",
  ];
  const after: McpScope[] = ["rankheld:project:read"];

  it("serves a session whose scopes still match", async () => {
    await consent(before);
    await openSession(before);
    expect(await send(before)).toEqual({ served: true, status: undefined });
  });

  it("closes the session when the new token lost a scope", async () => {
    await consent(after);
    await openSession(before);
    expect(await send(after)).toEqual({ served: false, status: 404 });
    expect(await manager.lookupRecord("iso-stale")).toBeNull();
  });

  it("closes the session when the consent lost a scope, even with the old token", async () => {
    await consent(before);
    await openSession(before);
    await consent(after);
    expect(await send(before)).toEqual({ served: false, status: 404 });
    expect(await manager.lookupRecord("iso-stale")).toBeNull();
  });
});
