import {
  pgTable,
  text,
  boolean,
  timestamp,
  integer,
  bigint,
  bigserial,
  jsonb,
  uniqueIndex,
  index,
  serial,
} from "drizzle-orm/pg-core";
import { idColumns } from "./_helpers";
import { user } from "./auth-users";
import { projects } from "./projects-teams";

export const mcpOauthClients = pgTable(
  "mcp_oauth_clients",
  {
    ...idColumns("mcp_oauth_clients"),
    clientId: text("client_id").notNull(),
    clientSecretHash: text("client_secret_hash"),
    clientName: text("client_name").notNull(),
    verifiedOrigin: text("verified_origin"),
    redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
    grantTypes: text("grant_types").array().notNull(),
    responseTypes: text("response_types").array().notNull(),
    scope: text("scope").notNull(),
    tokenEndpointAuthMethod: text("token_endpoint_auth_method")
      .notNull()
      .default("none"),
    createdByUserId: text("created_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => ({
    clientIdIdx: uniqueIndex("mcp_oauth_clients_client_id_idx").on(
      table.clientId,
    ),
  }),
);

export const mcpOauthConsents = pgTable(
  "mcp_oauth_consents",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    clientId: text("client_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    resource: text("resource").notNull(),
    scope: text("scope").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => ({
    clientUserResourceIdx: index(
      "mcp_oauth_consents_client_user_resource_idx",
    ).on(table.clientId, table.userId, table.resource),
  }),
);

export const mcpOauthAuthorizationCodes = pgTable(
  "mcp_oauth_authorization_codes",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    codeHash: text("code_hash").notNull(),
    clientId: text("client_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    redirectUri: text("redirect_uri").notNull(),
    codeChallenge: text("code_challenge").notNull(),
    codeChallengeMethod: text("code_challenge_method").notNull(),
    resource: text("resource").notNull(),
    scope: text("scope").notNull(),
    consentId: integer("consent_id").references(() => mcpOauthConsents.id, {
      onDelete: "set null",
    }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    codeHashIdx: uniqueIndex("mcp_oauth_authorization_codes_code_hash_idx").on(
      table.codeHash,
    ),
  }),
);

export const mcpOauthRefreshTokens = pgTable(
  "mcp_oauth_refresh_tokens",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tokenHash: text("token_hash").notNull(),
    familyId: text("family_id").notNull(),
    clientId: text("client_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    resource: text("resource").notNull(),
    scope: text("scope").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    rotatedAt: timestamp("rotated_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    tokenHashIdx: uniqueIndex("mcp_oauth_refresh_tokens_token_hash_idx").on(
      table.tokenHash,
    ),
    familyIdIdx: index("mcp_oauth_refresh_tokens_family_id_idx").on(
      table.familyId,
    ),
  }),
);

export const mcpToolInvocations = pgTable(
  "mcp_tool_invocations",
  {
    ...idColumns("mcp_tool_invocations"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    toolName: text("tool_name").notNull(),
    projectId: integer("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    requestId: text("request_id").notNull(),
    scopes: text("scopes").array().notNull(),
    status: text("status").notNull(),
    durationMs: integer("duration_ms"),
    inputHash: text("input_hash"),
    outputSummary: text("output_summary"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    userCreatedAtIdx: index("mcp_tool_invocations_user_created_at_idx").on(
      table.userId,
      table.createdAt.desc(),
    ),
    clientCreatedAtIdx: index("mcp_tool_invocations_client_created_at_idx").on(
      table.clientId,
      table.createdAt.desc(),
    ),
  }),
);

// A user's own bearer keys for MCP clients without OAuth. Of a key only the
// SHA-256 and a short hint are stored. `projectIds` null means every project of the user; an array
// is the selection, and a deleted project simply stops matching.
export const mcpApiKeys = pgTable(
  "mcp_api_keys",
  {
    ...idColumns("mcp_api_keys"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    keyHash: text("key_hash").notNull(),
    // The first characters after the prefix, so a user can tell keys apart.
    keyHint: text("key_hint").notNull(),
    scopes: text("scopes").array().notNull(),
    projectIds: bigint("project_ids", { mode: "number" }).array(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    keyHashIdx: uniqueIndex("mcp_api_keys_key_hash_idx").on(table.keyHash),
    userIdIdx: index("mcp_api_keys_user_id_idx").on(table.userId),
  }),
);

export const adminMcpInvocations = pgTable(
  "admin_mcp_invocations",
  {
    id: serial("id").primaryKey(),
    principal: text("principal").notNull(),
    sessionId: text("session_id"),
    toolName: text("tool_name").notNull(),
    requestId: text("request_id").notNull(),
    inputHash: text("input_hash").notNull(),
    outputSummary: text("output_summary").notNull(),
    status: text("status").notNull(),
    wasConfirmed: boolean("was_confirmed").default(false).notNull(),
    durationMs: integer("duration_ms"),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    toolCreatedIdx: index("admin_mcp_invocations_tool_created_idx").on(
      table.toolName,
      table.createdAt,
    ),
  }),
);

export const mcpProjectContexts = pgTable(
  "mcp_project_contexts",
  {
    ...idColumns("mcp_project_contexts"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    contextKey: text("context_key").notNull(),
    content: text("content").notNull(),
    contentType: text("content_type").notNull().default("text/markdown"),
    visibility: text("visibility").notNull().default("private"),
    sourceClientId: text("source_client_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    projectUserKeyIdx: uniqueIndex(
      "mcp_project_contexts_project_user_key_idx",
    ).on(table.projectId, table.userId, table.contextKey),
  }),
);
