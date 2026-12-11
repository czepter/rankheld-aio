import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import {
  callEndpoint,
  callEndpointWithResponse,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { signMcpAccessToken } from "#server/utils/mcp/token";
import type {
  McpApiKeyCreateResponse,
  McpApiKeyListResponse,
  McpApiKeyOptionsResponse,
} from "~~/shared/utils/mcp-api-keys";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

describeIntegration("/api/account/mcp/keys", () => {
  let list: typeof import("#server/api/account/mcp/keys/index.get").default;
  let create: typeof import("#server/api/account/mcp/keys/index.post").default;
  let options: typeof import("#server/api/account/mcp/keys/options.get").default;
  let revoke: typeof import("#server/api/account/mcp/keys/[id].delete").default;

  beforeAll(async () => {
    list = (await import("#server/api/account/mcp/keys/index.get")).default;
    create = (await import("#server/api/account/mcp/keys/index.post")).default;
    options = (await import("#server/api/account/mcp/keys/options.get"))
      .default;
    revoke = (await import("#server/api/account/mcp/keys/[id].delete")).default;
  });

  beforeEach(async () => {
    await withCleanDb(async () => {
      await makeUser({ id: "route-user" });
      await makeUser({ id: "route-other" });
      await makeProject({ userId: "route-user", cuid: "route-p", name: "P" });
    });
  });

  const body = {
    name: "CI",
    scopes: ["rankheld:project:read"],
    projects: ["route-p"],
  };

  const newKey = () =>
    callEndpointWithResponse<McpApiKeyCreateResponse>(create, { body });

  it("shows the secret in the create response and nowhere else", async () => {
    await mockSession("route-user");
    const created = await newKey();
    expect(created.statusCode).toBe(201);
    expect(created.headers["cache-control"]).toBe("no-store");
    expect(created.body.key).toMatch(/^rh_/);

    const listed = await callEndpoint<McpApiKeyListResponse>(list);
    expect(listed.keys).toEqual([created.body.apiKey]);
    expect(listed.keys[0]).toEqual({
      id: expect.any(String),
      name: "CI",
      keyHint: created.body.key.slice(3, 7),
      scopes: ["rankheld:project:read"],
      allProjects: false,
      projects: [{ cuid: "route-p", name: "P" }],
      createdAt: expect.any(String),
      expiresAt: expect.any(String),
      lastUsedAt: null,
      expired: false,
    });
    expect(JSON.stringify(listed)).not.toContain(created.body.key.slice(3));
  });

  it("offers projects and scopes", async () => {
    await mockSession("route-user");
    const result = await callEndpoint<McpApiKeyOptionsResponse>(options);
    expect(result.projects).toEqual([
      { cuid: "route-p", name: "P", rootUrl: expect.any(String) },
    ]);
    expect(result.scopes.map((s) => s.scope)).not.toContain("rankheld:admin");
  });

  it("answers 400 with a code for a bad body and 404 for a foreign project", async () => {
    await mockSession("route-user");
    for (const bad of [
      {},
      { ...body, projects: "some" },
      { ...body, userId: "route-other" },
      { ...body, expiresInDays: "90" },
    ]) {
      await expect(callEndpoint(create, { body: bad })).rejects.toMatchObject({
        statusCode: 400,
        data: { code: "invalid_body" },
      });
    }
    await expect(
      callEndpoint(create, { body: { ...body, scopes: ["rankheld:admin"] } }),
    ).rejects.toMatchObject({
      statusCode: 400,
      data: { code: "invalid_scopes" },
    });

    await mockSession("route-other");
    await expect(callEndpoint(create, { body })).rejects.toMatchObject({
      statusCode: 404,
      statusMessage: "Project not found",
    });
  });

  it("revokes only the caller's own key", async () => {
    await mockSession("route-user");
    const id = (await newKey()).body.apiKey.id;
    const remove = () =>
      callEndpoint(revoke, { method: "DELETE", params: { id } });

    await mockSession("route-other");
    expect((await callEndpoint<McpApiKeyListResponse>(list)).keys).toEqual([]);
    await expect(remove()).rejects.toMatchObject({ statusCode: 404 });

    await mockSession("route-user");
    expect(await remove()).toEqual({ ok: true });
    expect((await callEndpoint<McpApiKeyListResponse>(list)).keys).toEqual([]);
  });

  it("is closed to API keys and OAuth tokens: a session cookie only", async () => {
    await mockSession("route-user");
    const { key } = (await newKey()).body;
    const oauthToken = await signMcpAccessToken(
      {
        issuer: "http://localhost:9999",
        subject: "route-user",
        audience: "http://localhost:9999/api/mcp",
        scopes: ["rankheld:project:read"],
        clientId: "mcp_client",
        tokenId: "t",
        expiresInSeconds: 60,
      },
      process.env.BETTER_AUTH_SECRET!,
    );

    // The real Better Auth instance, as the routes use it in production.
    const real =
      await vi.importActual<typeof import("#server/utils/auth")>(
        "#server/utils/auth",
      );
    const mocked = (await import("#server/utils/auth")).auth.api.getSession;
    vi.mocked(mocked).mockImplementation(((input: never) =>
      real.auth.api.getSession(input)) as never);

    for (const token of [key, oauthToken]) {
      const headers = { authorization: `Bearer ${token}` };
      for (const call of [
        () => callEndpoint(list, { headers }),
        () => callEndpoint(options, { headers }),
        () => callEndpoint(create, { headers, body }),
        () =>
          callEndpoint(revoke, {
            headers,
            method: "DELETE",
            params: { id: "x" },
          }),
      ]) {
        await expect(call()).rejects.toMatchObject({ statusCode: 401 });
      }
    }
  });
});
