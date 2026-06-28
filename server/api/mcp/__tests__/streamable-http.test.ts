import { beforeEach, describe, expect, it, vi } from "vitest";

const issuer = "https://rankheld.example.com";

const mocks = vi.hoisted(() => ({
  createPostgresMcpOAuthStore: vi.fn(() => ({ kind: "store" })),
  createRankheldMcpToolHandlers: vi.fn(() => ({ kind: "handlers" })),
  getMcpTokenIssuerOptions: vi.fn(() => ({ kind: "token-options" })),
  handleMcpJsonRpc: vi.fn(),
  isMcpJsonRpcNoResponse: vi.fn(),
  noResponse: Symbol("mcp-json-rpc-no-response"),
  sendNoContent: vi.fn(
    (event: { responseStatus?: number }, statusCode: number) => {
      event.responseStatus = statusCode;
      return undefined;
    },
  ),
}));

vi.mock("#server/utils/mcp/oauth-store", () => ({
  createPostgresMcpOAuthStore: mocks.createPostgresMcpOAuthStore,
}));

vi.mock("#server/utils/mcp/oauth-runtime", () => ({
  getMcpTokenIssuerOptions: mocks.getMcpTokenIssuerOptions,
}));

vi.mock("#server/utils/mcp/server", () => ({
  handleMcpJsonRpc: mocks.handleMcpJsonRpc,
  isMcpJsonRpcNoResponse: mocks.isMcpJsonRpcNoResponse,
}));

vi.mock("#server/utils/mcp/tools/handlers", () => ({
  createRankheldMcpToolHandlers: mocks.createRankheldMcpToolHandlers,
}));

function createEvent(body: unknown) {
  return {
    body,
    headers: new Headers([["authorization", "Bearer token_1"]]),
    responseHeaders: {} as Record<string, string>,
    responseStatus: undefined as number | undefined,
  };
}

function createHttpError(input: { message?: string; statusCode: number }) {
  return Object.assign(new Error(input.message), input);
}

async function loadHandler() {
  vi.resetModules();
  vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
  vi.stubGlobal("useRuntimeConfig", () => ({
    public: { betterAuthUrl: issuer },
  }));
  vi.stubGlobal("readBody", async (event: { body: unknown }) => event.body);
  vi.stubGlobal("getHeader", (event: { headers: Headers }, name: string) =>
    event.headers.get(name),
  );
  vi.stubGlobal("sendNoContent", mocks.sendNoContent);
  vi.stubGlobal(
    "setHeader",
    (
      event: { responseHeaders: Record<string, string> },
      key: string,
      value: string,
    ) => {
      event.responseHeaders[key] = value;
    },
  );
  vi.stubGlobal("createError", createHttpError);

  const endpoint = await import("../index.post");
  return endpoint.default as (event: ReturnType<typeof createEvent>) => unknown;
}

describe("POST /api/mcp streamable HTTP behavior", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.handleMcpJsonRpc.mockResolvedValue(mocks.noResponse);
    mocks.isMcpJsonRpcNoResponse.mockImplementation(
      (response) => response === mocks.noResponse,
    );
  });

  it("returns HTTP 202 with no body for JSON-RPC notifications", async () => {
    const handler = await loadHandler();
    const event = createEvent({
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });

    const result = await handler(event);

    expect(result).toBeUndefined();
    expect(event.responseStatus).toBe(202);
    expect(mocks.sendNoContent).toHaveBeenCalledWith(event, 202);
    expect(mocks.handleMcpJsonRpc).toHaveBeenCalledWith(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      expect.objectContaining({
        authorization: "Bearer token_1",
        metadataUrl:
          "https://rankheld.example.com/.well-known/oauth-protected-resource",
      }),
    );
  });
});
