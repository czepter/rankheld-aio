import type { McpScope } from "./metadata";
import { MCP_SCOPES } from "./metadata";
import { createOpaqueToken, hashToken, verifyPkceS256 } from "./crypto";
import { oauthError } from "./oauth-error";
import { signMcpAccessToken } from "./token";

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30;

export type McpOAuthClientRecord = {
  clientId: string;
  clientSecretHash: string | null;
  clientName: string;
  verifiedOrigin: string | null;
  redirectUris: string[];
  grantTypes: string[];
  responseTypes: string[];
  scope: string;
  tokenEndpointAuthMethod: string;
  createdByUserId: string | null;
  revokedAt?: Date | null;
};

export type McpAuthorizationCodeRecord = {
  codeHash: string;
  clientId: string;
  userId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string;
  scope: string;
  consentId: number | null;
  expiresAt: Date;
  usedAt?: Date | null;
};

export type McpRefreshTokenRecord = {
  tokenHash: string;
  familyId: string;
  clientId: string;
  userId: string;
  resource: string;
  scope: string;
  expiresAt: Date;
  rotatedAt?: Date | null;
  revokedAt?: Date | null;
};

export type ConsentRecord = {
  id: number;
  clientId: string;
  userId: string;
  resource: string;
  scope: string;
  createdAt: Date;
  revokedAt: Date | null;
};

export type ConsentWithClientInfo = ConsentRecord & {
  clientName: string;
  verifiedOrigin: string | null;
};

export type McpOAuthStore = {
  createClient(input: McpOAuthClientRecord): Promise<McpOAuthClientRecord>;
  findClient(clientId: string): Promise<McpOAuthClientRecord | null>;
  createAuthorizationCode(
    input: McpAuthorizationCodeRecord,
  ): Promise<McpAuthorizationCodeRecord>;
  findAuthorizationCodeByHash(
    codeHash: string,
  ): Promise<McpAuthorizationCodeRecord | null>;
  markAuthorizationCodeUsed(codeHash: string, usedAt: Date): Promise<void>;
  createRefreshToken(
    input: McpRefreshTokenRecord,
  ): Promise<McpRefreshTokenRecord>;
  findRefreshTokenByHash(
    tokenHash: string,
  ): Promise<McpRefreshTokenRecord | null>;
  rotateRefreshToken(tokenHash: string, rotatedAt: Date): Promise<void>;
  revokeRefreshTokenFamily(familyId: string, revokedAt: Date): Promise<void>;
  revokeRefreshToken(tokenHash: string, revokedAt: Date): Promise<void>;
  findActiveConsent(
    clientId: string,
    userId: string,
    resource: string,
  ): Promise<ConsentRecord | null>;
  createConsent(input: {
    clientId: string;
    userId: string;
    resource: string;
    scope: string;
  }): Promise<ConsentRecord>;
  revokeConsentAndTokens(clientId: string, userId: string): Promise<void>;
  listActiveConsentsForUser(userId: string): Promise<ConsentWithClientInfo[]>;
};

export type McpTokenIssuerOptions = {
  issuer: string;
  audience: string;
  secret: string;
};

type RegisterClientRequest = {
  client_name?: unknown;
  redirect_uris?: unknown;
  scope?: unknown;
  token_endpoint_auth_method?: unknown;
};

type AuthorizationCodeExchangeRequest = {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
  resource: string;
};

type RefreshTokenRequest = {
  refreshToken: string;
  clientId: string;
  // Optional per RFC 8707: refresh tokens are already resource-bound at issue
  // time, so clients (Claude included) may omit `resource` on refresh.
  resource?: string;
};

function assertKnownScopes(scope: string) {
  const allowed = new Set<string>(MCP_SCOPES);
  const scopes = scope.split(/\s+/).filter(Boolean);
  for (const item of scopes) {
    if (!allowed.has(item)) {
      throw oauthError(400, "invalid_scope", `Unsupported scope: ${item}`);
    }
  }
  return scopes.join(" ");
}

function isLocalhost(hostname: string) {
  return (
    hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]"
  );
}

function validateRedirectUri(value: unknown) {
  if (typeof value !== "string" || value.includes("*")) {
    throw oauthError(400, "invalid_request", "Invalid redirect URI");
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw oauthError(400, "invalid_request", "Invalid redirect URI");
  }

  if (url.protocol === "https:") return value;
  if (url.protocol === "http:" && isLocalhost(url.hostname)) return value;

  throw oauthError(400, "invalid_request", "Invalid redirect URI");
}

export async function registerMcpClient(
  body: RegisterClientRequest,
  store: McpOAuthStore,
  verifiedOrigin: string | null = null,
) {
  if (!Array.isArray(body.redirect_uris) || body.redirect_uris.length === 0) {
    throw oauthError(400, "invalid_request", "redirect_uris is required");
  }

  const redirectUris = body.redirect_uris.map(validateRedirectUri);
  const clientName =
    typeof body.client_name === "string" && body.client_name.trim()
      ? body.client_name.trim()
      : "Rankheld MCP Client";
  // RFC 7591 makes `scope` optional at registration. Clients that omit it
  // (Claude's connectors among them) otherwise get a narrow default and then
  // hit `invalid_scope` at /authorize the moment they request the advertised
  // `scopes_supported` set — a hard 400 that never reaches the consent screen.
  // Register the full supported set when scope is omitted; /oauth-consent stays
  // the real grant gate, so the user still approves exactly what is granted.
  const scope = assertKnownScopes(
    typeof body.scope === "string" && body.scope.trim()
      ? body.scope
      : MCP_SCOPES.join(" "),
  );
  const hasTokenEndpointAuthMethod = Object.prototype.hasOwnProperty.call(
    body,
    "token_endpoint_auth_method",
  );
  if (
    hasTokenEndpointAuthMethod &&
    body.token_endpoint_auth_method !== "none"
  ) {
    throw oauthError(
      400,
      "invalid_client",
      "Only public-client token endpoint authentication is supported",
    );
  }

  const tokenEndpointAuthMethod = "none";

  const clientId = `mcp_${createOpaqueToken(18)}`;
  await store.createClient({
    clientId,
    clientSecretHash: null,
    clientName,
    verifiedOrigin,
    redirectUris,
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    scope,
    tokenEndpointAuthMethod,
    createdByUserId: null,
  });

  return {
    client_id: clientId,
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    scope,
    token_endpoint_auth_method: tokenEndpointAuthMethod,
  };
}

function assertFreshClient(client: McpOAuthClientRecord | null) {
  if (!client || client.revokedAt)
    throw oauthError(400, "invalid_client", "Invalid OAuth client");
  return client;
}

function assertResource(resource: string, audience: string) {
  if (resource !== audience) {
    throw oauthError(400, "invalid_target", "Invalid OAuth resource");
  }
}

function assertCodeUsable(code: McpAuthorizationCodeRecord | null) {
  if (!code || code.usedAt || code.expiresAt.getTime() <= Date.now()) {
    throw oauthError(400, "invalid_grant", "Invalid authorization code");
  }
  return code;
}

export type AuthorizationRequestParams = {
  responseType?: string;
  clientId?: string;
  redirectUri?: string;
  codeChallenge?: string;
  codeChallengeMethod?: string;
  state?: string;
  scope?: string;
  resource?: string;
  prompt?: string;
};

export type ValidatedAuthorizationRequest = {
  client: McpOAuthClientRecord;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state: string | undefined;
  scope: string;
  resource: string;
  forceConsent: boolean;
};

export async function validateAuthorizationRequest(
  params: AuthorizationRequestParams,
  store: McpOAuthStore,
  tokenOptions: McpTokenIssuerOptions,
): Promise<ValidatedAuthorizationRequest> {
  const resource = params.resource ?? tokenOptions.audience;

  if (
    params.responseType !== "code" ||
    !params.clientId ||
    !params.redirectUri ||
    !params.codeChallenge ||
    params.codeChallengeMethod !== "S256" ||
    resource !== tokenOptions.audience
  ) {
    throw oauthError(400, "invalid_request", "Invalid authorization request");
  }

  const client = await store.findClient(params.clientId);
  if (
    !client ||
    client.revokedAt ||
    !client.redirectUris.includes(params.redirectUri)
  ) {
    throw oauthError(400, "invalid_client", "Invalid OAuth client");
  }

  const requestedScope = params.scope ?? client.scope;
  const registeredScopes = new Set(client.scope.split(/\s+/).filter(Boolean));
  for (const item of requestedScope.split(/\s+/).filter(Boolean)) {
    if (!registeredScopes.has(item)) {
      throw oauthError(
        400,
        "invalid_scope",
        `Scope not registered for client: ${item}`,
      );
    }
  }

  return {
    client,
    clientId: params.clientId,
    redirectUri: params.redirectUri,
    codeChallenge: params.codeChallenge,
    codeChallengeMethod: params.codeChallengeMethod,
    state: params.state,
    scope: requestedScope,
    resource,
    forceConsent: params.prompt === "consent",
  };
}

export type IssueAuthorizationCodeInput = {
  userId: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string;
  scope: string;
  consentId: number | null;
};

export async function issueAuthorizationCode(
  input: IssueAuthorizationCodeInput,
  store: McpOAuthStore,
): Promise<string> {
  const code = createOpaqueToken();
  await store.createAuthorizationCode({
    codeHash: hashToken(code),
    clientId: input.clientId,
    userId: input.userId,
    redirectUri: input.redirectUri,
    codeChallenge: input.codeChallenge,
    codeChallengeMethod: input.codeChallengeMethod,
    resource: input.resource,
    scope: input.scope,
    consentId: input.consentId,
    expiresAt: new Date(Date.now() + 5 * 60 * 1000),
  });
  return code;
}

async function buildTokenResponse(
  input: {
    userId: string;
    clientId: string;
    resource: string;
    scope: string;
    familyId?: string;
    issueRefreshToken: boolean;
  },
  store: McpOAuthStore,
  tokenOptions: McpTokenIssuerOptions,
) {
  const scopes = input.scope.split(/\s+/).filter(Boolean) as McpScope[];
  const accessToken = await signMcpAccessToken(
    {
      issuer: tokenOptions.issuer,
      subject: input.userId,
      audience: tokenOptions.audience,
      scopes,
      clientId: input.clientId,
      tokenId: createOpaqueToken(16),
      expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
    },
    tokenOptions.secret,
  );

  let refreshToken: string | undefined;
  if (input.issueRefreshToken) {
    refreshToken = createOpaqueToken();
    await store.createRefreshToken({
      tokenHash: hashToken(refreshToken),
      familyId: input.familyId ?? createOpaqueToken(16),
      clientId: input.clientId,
      userId: input.userId,
      resource: input.resource,
      scope: input.scope,
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
    });
  }

  return {
    access_token: accessToken,
    token_type: "Bearer" as const,
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    scope: input.scope,
    refresh_token: refreshToken,
  };
}

export async function exchangeAuthorizationCode(
  request: AuthorizationCodeExchangeRequest,
  store: McpOAuthStore,
  tokenOptions: McpTokenIssuerOptions,
) {
  assertResource(request.resource, tokenOptions.audience);
  const client = assertFreshClient(await store.findClient(request.clientId));
  if (!client.redirectUris.includes(request.redirectUri)) {
    throw oauthError(400, "invalid_grant", "Invalid redirect URI");
  }

  const code = assertCodeUsable(
    await store.findAuthorizationCodeByHash(hashToken(request.code)),
  );
  if (
    code.clientId !== request.clientId ||
    code.redirectUri !== request.redirectUri ||
    code.resource !== request.resource ||
    code.codeChallengeMethod !== "S256" ||
    !verifyPkceS256(request.codeVerifier, code.codeChallenge)
  ) {
    throw oauthError(400, "invalid_grant", "Invalid authorization code");
  }

  await store.markAuthorizationCodeUsed(code.codeHash, new Date());

  return buildTokenResponse(
    {
      userId: code.userId,
      clientId: code.clientId,
      resource: code.resource,
      scope: code.scope,
      issueRefreshToken: code.scope.split(/\s+/).includes("offline_access"),
    },
    store,
    tokenOptions,
  );
}

export async function refreshMcpAccessToken(
  request: RefreshTokenRequest,
  store: McpOAuthStore,
  tokenOptions: McpTokenIssuerOptions,
) {
  assertFreshClient(await store.findClient(request.clientId));

  const tokenHash = hashToken(request.refreshToken);
  const token = await store.findRefreshTokenByHash(tokenHash);
  if (!token || token.clientId !== request.clientId) {
    throw oauthError(400, "invalid_grant", "Invalid refresh token");
  }

  // If the client re-sends `resource`, it must match the token's binding; when
  // omitted we fall back to the resource the token was issued for.
  if (request.resource && request.resource !== token.resource) {
    throw oauthError(400, "invalid_target", "Invalid OAuth resource");
  }
  assertResource(token.resource, tokenOptions.audience);

  if (token.rotatedAt) {
    await store.revokeRefreshTokenFamily(token.familyId, new Date());
    throw oauthError(400, "invalid_grant", "Refresh token reuse detected");
  }

  if (token.revokedAt || token.expiresAt.getTime() <= Date.now()) {
    throw oauthError(400, "invalid_grant", "Invalid refresh token");
  }

  await store.rotateRefreshToken(tokenHash, new Date());

  return buildTokenResponse(
    {
      userId: token.userId,
      clientId: token.clientId,
      resource: token.resource,
      scope: token.scope,
      familyId: token.familyId,
      issueRefreshToken: true,
    },
    store,
    tokenOptions,
  );
}

export function createMemoryMcpOAuthStore(): McpOAuthStore {
  const clients = new Map<string, McpOAuthClientRecord>();
  const codes = new Map<string, McpAuthorizationCodeRecord>();
  const refreshTokens = new Map<string, McpRefreshTokenRecord>();
  const consents = new Map<number, ConsentRecord>();
  let nextConsentId = 1;

  return {
    async createClient(input) {
      clients.set(input.clientId, { ...input });
      return { ...input };
    },
    async findClient(clientId) {
      const client = clients.get(clientId);
      return client ? { ...client } : null;
    },
    async createAuthorizationCode(input) {
      codes.set(input.codeHash, { ...input });
      return { ...input };
    },
    async findAuthorizationCodeByHash(codeHash) {
      const code = codes.get(codeHash);
      return code ? { ...code } : null;
    },
    async markAuthorizationCodeUsed(codeHash, usedAt) {
      const code = codes.get(codeHash);
      if (code) code.usedAt = usedAt;
    },
    async createRefreshToken(input) {
      refreshTokens.set(input.tokenHash, { ...input });
      return { ...input };
    },
    async findRefreshTokenByHash(tokenHash) {
      const token = refreshTokens.get(tokenHash);
      return token ? { ...token } : null;
    },
    async rotateRefreshToken(tokenHash, rotatedAt) {
      const token = refreshTokens.get(tokenHash);
      if (token) token.rotatedAt = rotatedAt;
    },
    async revokeRefreshTokenFamily(familyId, revokedAt) {
      for (const token of refreshTokens.values()) {
        if (token.familyId === familyId) token.revokedAt = revokedAt;
      }
    },
    async revokeRefreshToken(tokenHash, revokedAt) {
      const token = refreshTokens.get(tokenHash);
      if (token) token.revokedAt = revokedAt;
    },
    async findActiveConsent(clientId, userId, resource) {
      for (const consent of consents.values()) {
        if (
          consent.clientId === clientId &&
          consent.userId === userId &&
          consent.resource === resource &&
          !consent.revokedAt
        ) {
          return { ...consent };
        }
      }
      return null;
    },
    async createConsent(input) {
      for (const consent of consents.values()) {
        if (
          consent.clientId === input.clientId &&
          consent.userId === input.userId &&
          consent.resource === input.resource &&
          !consent.revokedAt
        ) {
          consent.revokedAt = new Date();
        }
      }
      const record: ConsentRecord = {
        id: nextConsentId++,
        clientId: input.clientId,
        userId: input.userId,
        resource: input.resource,
        scope: input.scope,
        createdAt: new Date(),
        revokedAt: null,
      };
      consents.set(record.id, record);
      return { ...record };
    },
    async revokeConsentAndTokens(clientId, userId) {
      const revokedAt = new Date();
      for (const consent of consents.values()) {
        if (
          consent.clientId === clientId &&
          consent.userId === userId &&
          !consent.revokedAt
        ) {
          consent.revokedAt = revokedAt;
        }
      }
      for (const token of refreshTokens.values()) {
        if (
          token.clientId === clientId &&
          token.userId === userId &&
          !token.revokedAt
        ) {
          token.revokedAt = revokedAt;
        }
      }
    },
    async listActiveConsentsForUser(userId) {
      const result: ConsentWithClientInfo[] = [];
      for (const consent of consents.values()) {
        if (consent.userId !== userId || consent.revokedAt) continue;
        const client = clients.get(consent.clientId);
        result.push({
          ...consent,
          clientName: client?.clientName ?? "Unknown client",
          verifiedOrigin: client?.verifiedOrigin ?? null,
        });
      }
      return result;
    },
  };
}
