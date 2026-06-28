import type { McpScope } from "./metadata";
import type { McpOAuthStore, McpTokenIssuerOptions } from "./oauth";
import { requireMcpBearerAuth } from "./auth";
import { requireMcpScope } from "./scope";

export const RANKHELD_MCP_INSTRUCTIONS =
  "Use Rankheld MCP tools only for the authenticated user's projects. Read tools return compact SEO/GSC/CWV context. Write tools may create or update performance annotations, keyword target-page mappings, and project agent context only when the token has the matching scope. Never request secrets in tool input.";

type McpToolDefinition = {
  name: string;
  description: string;
  requiredScope: McpScope;
  inputSchema: Record<string, unknown>;
};

export const RANKHELD_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "rankheld_list_projects",
    description: "List Rankheld projects visible to the authenticated user.",
    requiredScope: "rankheld:project:read",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", minimum: 1, maximum: 100 },
        cursor: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "rankheld_get_project_context",
    description:
      "Return compact project metadata and available metric context.",
    requiredScope: "rankheld:project:read",
    inputSchema: {
      type: "object",
      required: ["project_cuid"],
      properties: { project_cuid: { type: "string" } },
      additionalProperties: false,
    },
  },
  {
    name: "rankheld_analyze_performance",
    description: "Analyze project GSC/CWV/page performance for a date range.",
    requiredScope: "rankheld:analysis:read",
    inputSchema: { type: "object", additionalProperties: true },
  },
  {
    name: "rankheld_list_sync_events",
    description: "List recent sync and worker events for a project.",
    requiredScope: "rankheld:analysis:read",
    inputSchema: { type: "object", additionalProperties: true },
  },
  {
    name: "rankheld_get_annotation_timeline",
    description: "Read existing performance annotations for a project.",
    requiredScope: "rankheld:analysis:read",
    inputSchema: { type: "object", additionalProperties: true },
  },
  {
    name: "rankheld_get_measure_board",
    description: "Read measure annotations grouped by status and priority.",
    requiredScope: "rankheld:analysis:read",
    inputSchema: { type: "object", additionalProperties: true },
  },
  {
    name: "rankheld_create_annotation",
    description: "Create a performance annotation or measure.",
    requiredScope: "rankheld:annotation:write",
    inputSchema: { type: "object", additionalProperties: true },
  },
  {
    name: "rankheld_update_annotation",
    description: "Update a performance annotation or measure.",
    requiredScope: "rankheld:annotation:write",
    inputSchema: { type: "object", additionalProperties: true },
  },
  {
    name: "rankheld_set_project_context",
    description: "Persist project-specific agent context.",
    requiredScope: "rankheld:context:write",
    inputSchema: { type: "object", additionalProperties: true },
  },
  {
    name: "rankheld_set_keyword_target_page",
    description: "Set the target page mapping for a project keyword query.",
    requiredScope: "rankheld:keyword:write",
    inputSchema: {
      type: "object",
      required: ["project_cuid", "target_page_cuid"],
      anyOf: [
        { required: ["keyword_query"] },
        { required: ["keyword_query_cuid"] },
      ],
      properties: {
        project_cuid: { type: "string" },
        keyword_query: { type: "string" },
        keyword_query_cuid: { type: "string" },
        target_page_cuid: { type: "string" },
      },
      additionalProperties: false,
    },
  },
];

type JsonRpcRequest = {
  jsonrpc: "2.0";
  id?: string | number | null;
  method?: string;
  params?: unknown;
};

export const MCP_JSON_RPC_NO_RESPONSE = Symbol("mcp-json-rpc-no-response");

export type McpJsonRpcNoResponse = typeof MCP_JSON_RPC_NO_RESPONSE;

export function isMcpJsonRpcNoResponse(
  response: unknown,
): response is McpJsonRpcNoResponse {
  return response === MCP_JSON_RPC_NO_RESPONSE;
}

type McpHandlerOptions = {
  authorization: string | undefined;
  store: McpOAuthStore;
  tokenOptions: McpTokenIssuerOptions;
  metadataUrl: string;
  toolHandlers?: Partial<Record<string, McpToolHandler>>;
};

type McpToolHandler = (input: {
  input: Record<string, unknown>;
  auth: Awaited<ReturnType<typeof requireMcpBearerAuth>>;
}) => Promise<unknown>;

function toolForName(name: string) {
  return RANKHELD_MCP_TOOLS.find((tool) => tool.name === name);
}

function isJsonRpcNotification(request: JsonRpcRequest) {
  return request.id === undefined && typeof request.method === "string";
}

export async function handleMcpJsonRpc(
  request: JsonRpcRequest,
  options: McpHandlerOptions,
) {
  const auth = await requireMcpBearerAuth(
    options.authorization,
    options.store,
    options.tokenOptions,
    options.metadataUrl,
  );

  if (isJsonRpcNotification(request)) {
    return MCP_JSON_RPC_NO_RESPONSE;
  }

  if (request.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id: request.id ?? null,
      result: {
        protocolVersion: "2025-06-18",
        instructions: RANKHELD_MCP_INSTRUCTIONS,
        serverInfo: { name: "rankheld", version: "0.1.0" },
        capabilities: { tools: {} },
      },
    };
  }

  if (request.method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id: request.id ?? null,
      result: {
        tools: RANKHELD_MCP_TOOLS.map(
          ({ requiredScope: _scope, ...tool }) => tool,
        ),
      },
    };
  }

  if (request.method === "tools/call") {
    const params = request.params as
      | { name?: unknown; arguments?: Record<string, unknown> }
      | undefined;
    const name = typeof params?.name === "string" ? params.name : "";
    const tool = toolForName(name);
    if (!tool) {
      throw Object.assign(new Error(`Unknown MCP tool: ${name}`), {
        statusCode: 404,
      });
    }

    requireMcpScope(auth.scopes, tool.requiredScope);
    const handler = options.toolHandlers?.[tool.name];
    if (handler) {
      return {
        jsonrpc: "2.0",
        id: request.id ?? null,
        result: {
          content: [
            {
              type: "json",
              json: await handler({
                input: params?.arguments ?? {},
                auth,
              }),
            },
          ],
        },
      };
    }

    return {
      jsonrpc: "2.0",
      id: request.id ?? null,
      result: {
        content: [
          {
            type: "text",
            text: `${tool.name} is registered but not implemented yet.`,
          },
        ],
      },
    };
  }

  throw Object.assign(new Error(`Unsupported MCP method: ${request.method}`), {
    statusCode: 400,
  });
}
