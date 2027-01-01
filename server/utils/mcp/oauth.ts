import type { McpScope } from "./metadata";
import {
  ADMIN_MCP_RESOURCE_PATH,
  ADMIN_MCP_SCOPE,
  ALL_OAUTH_SCOPES,
  scopesForResourcePath,
} from "./metadata";
import { createOpaqueToken, hashToken, verifyPkceS256 } from "./crypto";
import { oauthError } from "./oauth-error";
import { signMcpAccessToken } from "./token";

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30;
export const MAX_OAUTH_CLIENT_NAME_LENGTH = 128;
export const MAX_OAUTH_REDIRECT_URIS = 10;
export const MAX_OAUTH_REDIRECT_URI_LENGTH = 512;
export const MAX_OAUTH_SCOPE_LENGTH = 512;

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

/**
 * An access token from before the current consent belongs to one that has been
 * revoked since, even if the user has authorized the same client again.
 */
export function predatesConsent(
  issuedAtSeconds: number,
  consent: Pick<ConsentRecord, "createdAt">,
): boolean {
  return issuedAtSeconds < Math.floor(consent.createdAt.getTime() / 1000);
}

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
  markAuthorizationCodeUsed(codeHash: string, usedAt: Date): Promise<boolean>;
  createRefreshToken(
    input: McpRefreshTokenRecord,
  ): Promise<McpRefreshTokenRecord>;
  findRefreshTokenByHash(
    tokenHash: string,
  ): Promise<McpRefreshTokenRecord | null>;
  rotateRefreshToken(
    tokenHash: string,
    rotatedAt: Date,
    nextToken: McpRefreshTokenRecord,
  ): Promise<boolean>;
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
  /**
   * Replaces the scope of an active consent of this user and moves the
   * client's live refresh tokens to it. Null when the consent is not the
   * user's or is already revoked.
   */
  updateConsentScope(
    consentId: number,
    userId: string,
    scope: string,
  ): Promise<ConsentRecord | null>;
  listActiveConsentsForUser(userId: string): Promise<ConsentWithClientInfo[]>;
};

export type McpTokenIssuerOptions = {
  issuer: string;
  audience: string;
  /**
   * Audience of the admin MCP resource, when this authorization server also
   * issues tokens for it. Unset on verifier-only options (the user MCP never
   * needs to know about it) and in deployments that don't expose the admin
   * resource.
   */
  adminAudience?: string;
  secret: string;
};

function isAdminResource(resource: string, options: McpTokenIssuerOptions) {
  return Boolean(options.adminAudience) && resource === options.adminAudience;
}

function isAllowedResource(resource: string, options: McpTokenIssuerOptions) {
  return resource === options.audience || isAdminResource(resource, options);
}

/**
 * Scopes a token for `resource` may carry: the admin resource takes only the
 * operator scope (+ offline_access), everything else only the user scopes.
 * Keeping the two sets disjoint (bar offline_access) is what stops an
 * operator scope from riding on a user token and vice versa.
 */
function allowedScopesFor(
  resource: string,
  options: McpTokenIssuerOptions,
): readonly string[] {
  return scopesForResourcePath(
    isAdminResource(resource, options) ? ADMIN_MCP_RESOURCE_PATH : "/api/mcp",
  );
}

/**
 * The scopes a user may switch on or off for an existing consent: every scope
 * the consent's resource can carry. The user decides what a connected client
 * gets, so this is not limited to what the client asked for at registration.
 * `offline_access` is no right but how the connection stays alive, so it
 * stays as granted.
 */
export function editableConsentScopes(
  resource: string,
  options: McpTokenIssuerOptions,
): McpScope[] {
  return allowedScopesFor(resource, options).filter(
    (scope): scope is McpScope => scope !== "offline_access",
  );
}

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
  const allowed = new Set<string>(ALL_OAUTH_SCOPES);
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
  if (
    typeof value !== "string" ||
    value.length > MAX_OAUTH_REDIRECT_URI_LENGTH ||
    value.includes("*")
  ) {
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
  body: RegisterClientRequest | null | undefined,
  store: McpOAuthStore,
  verifiedOrigin: string | null = null,
) {
  const payload: RegisterClientRequest =
    body && typeof body === "object" && !Array.isArray(body) ? body : {};

  if (
    !Array.isArray(payload.redirect_uris) ||
    payload.redirect_uris.length === 0
  ) {
    throw oauthError(400, "invalid_request", "redirect_uris is required");
  }
  if (payload.redirect_uris.length > MAX_OAUTH_REDIRECT_URIS) {
    throw oauthError(
      400,
      "invalid_request",
      `At most ${MAX_OAUTH_REDIRECT_URIS} redirect_uris are allowed`,
    );
  }

  const redirectUris = payload.redirect_uris.map(validateRedirectUri);
  if (
    typeof payload.client_name === "string" &&
    payload.client_name.trim().length > MAX_OAUTH_CLIENT_NAME_LENGTH
  ) {
    throw oauthError(
      400,
      "invalid_request",
      `client_name must be at most ${MAX_OAUTH_CLIENT_NAME_LENGTH} characters`,
    );
  }
  const clientName =
    typeof payload.client_name === "string" && payload.client_name.trim()
      ? payload.client_name.trim()
      : "Rankheld MCP Client";
  if (
    typeof payload.scope === "string" &&
    payload.scope.length > MAX_OAUTH_SCOPE_LENGTH
  ) {
    throw oauthError(
      400,
      "invalid_request",
      `scope must be at most ${MAX_OAUTH_SCOPE_LENGTH} characters`,
    );
  }
  // RFC 7591 makes `scope` optional at registration. Clients that omit it
  // (Claude's connectors among them) otherwise get a narrow default and then
  // hit `invalid_scope` at /authorize the moment they request the advertised
  // `scopes_supported` set — a hard 400 that never reaches the consent screen.
  // Register the full supported set when scope is omitted; /oauth-consent stays
  // the real grant gate, so the user still approves exactly what is granted.
  const scope = assertKnownScopes(
    typeof payload.scope === "string" && payload.scope.trim()
      ? payload.scope
      : ALL_OAUTH_SCOPES.join(" "),
  );
  const hasTokenEndpointAuthMethod = Object.prototype.hasOwnProperty.call(
    payload,
    "token_endpoint_auth_method",
  );
  if (
    hasTokenEndpointAuthMethod &&
    payload.token_endpoint_auth_method !== "none"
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

function assertResource(resource: string, options: McpTokenIssuerOptions) {
  if (!isAllowedResource(resource, options)) {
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
  /** The target resource is the operator-only admin MCP. */
  requiresAdmin: boolean;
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
    !isAllowedResource(resource, tokenOptions)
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

  const registeredScopes = new Set(client.scope.split(/\s+/).filter(Boolean));
  const resourceScopes = new Set(allowedScopesFor(resource, tokenOptions));
  // A client registered with the full supported set (DCR default) that omits
  // `scope` here gets the part of it that is valid for THIS resource — never
  // the operator scope on a user token, never user scopes on the admin one.
  const requestedScope =
    params.scope ??
    Array.from(registeredScopes)
      .filter((item) => resourceScopes.has(item))
      .join(" ");
  const requestedItems = requestedScope.split(/\s+/).filter(Boolean);
  // `offline_access` alone grants nothing on the admin resource; a client that
  // predates the operator scope would otherwise get a consent screen for an
  // empty grant. Require the operator scope itself.
  if (
    requestedItems.length === 0 ||
    (isAdminResource(resource, tokenOptions) &&
      !requestedItems.includes(ADMIN_MCP_SCOPE))
  ) {
    throw oauthError(400, "invalid_scope", "No scope valid for this resource");
  }
  for (const item of requestedItems) {
    if (!registeredScopes.has(item)) {
      throw oauthError(
        400,
        "invalid_scope",
        `Scope not registered for client: ${item}`,
      );
    }
    if (!resourceScopes.has(item)) {
      throw oauthError(
        400,
        "invalid_scope",
        `Scope not valid for this resource: ${item}`,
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
    requiresAdmin: isAdminResource(resource, tokenOptions),
  };
}

/**
 * RFC 6749 §4.1.2.1 error redirect for a request whose `redirect_uri` has
 * already been validated against the registered client.
 */
export function buildAuthorizationErrorRedirect(
  request: Pick<ValidatedAuthorizationRequest, "redirectUri" | "state">,
  error: string,
  description?: string,
): URL {
  const redirect = new URL(request.redirectUri);
  redirect.searchParams.set("error", error);
  if (description) redirect.searchParams.set("error_description", description);
  if (request.state) redirect.searchParams.set("state", request.state);
  return redirect;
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
    existingRefreshToken?: string;
  },
  store: McpOAuthStore,
  tokenOptions: McpTokenIssuerOptions,
) {
  assertResource(input.resource, tokenOptions);
  const scopes = input.scope.split(/\s+/).filter(Boolean) as McpScope[];
  // Defence in depth: /authorize and /consent already enforce this, but this
  // is the last gate before a signed token exists.
  const resourceScopes = new Set(
    allowedScopesFor(input.resource, tokenOptions),
  );
  if (scopes.some((item) => !resourceScopes.has(item))) {
    throw oauthError(400, "invalid_scope", "Scope not valid for this resource");
  }
  const accessToken = await signMcpAccessToken(
    {
      issuer: tokenOptions.issuer,
      subject: input.userId,
      audience: input.resource,
      scopes,
      clientId: input.clientId,
      tokenId: createOpaqueToken(16),
      expiresInSeconds: ACCESS_TOKEN_TTL_SECONDS,
    },
    tokenOptions.secret,
  );

  let refreshToken: string | undefined = input.existingRefreshToken;
  if (input.issueRefreshToken && !refreshToken) {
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
  assertResource(request.resource, tokenOptions);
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

  const consumed = await store.markAuthorizationCodeUsed(
    code.codeHash,
    new Date(),
  );
  if (!consumed) {
    throw oauthError(400, "invalid_grant", "Invalid authorization code");
  }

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
  assertResource(token.resource, tokenOptions);

  if (token.rotatedAt) {
    await store.revokeRefreshTokenFamily(token.familyId, new Date());
    throw oauthError(400, "invalid_grant", "Refresh token reuse detected");
  }

  if (token.revokedAt || token.expiresAt.getTime() <= Date.now()) {
    throw oauthError(400, "invalid_grant", "Invalid refresh token");
  }

  // Consent revoked (or account banned, which revokes it) ends the grant.
  if (
    !(await store.findActiveConsent(
      token.clientId,
      token.userId,
      token.resource,
    ))
  ) {
    throw oauthError(400, "invalid_grant", "Invalid refresh token");
  }

  const resourceScopes = new Set(
    allowedScopesFor(token.resource, tokenOptions),
  );
  const tokenScopes = token.scope.split(/\s+/).filter(Boolean);
  if (tokenScopes.some((item) => !resourceScopes.has(item))) {
    throw oauthError(400, "invalid_scope", "Scope not valid for this resource");
  }

  const now = new Date();
  const nextRefreshToken = createOpaqueToken();
  const rotated = await store.rotateRefreshToken(tokenHash, now, {
    tokenHash: hashToken(nextRefreshToken),
    familyId: token.familyId,
    clientId: token.clientId,
    userId: token.userId,
    resource: token.resource,
    scope: token.scope,
    expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
  });
  if (!rotated) {
    await store.revokeRefreshTokenFamily(token.familyId, new Date());
    throw oauthError(400, "invalid_grant", "Refresh token reuse detected");
  }

  return buildTokenResponse(
    {
      userId: token.userId,
      clientId: token.clientId,
      resource: token.resource,
      scope: token.scope,
      familyId: token.familyId,
      issueRefreshToken: false,
      existingRefreshToken: nextRefreshToken,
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
      if (
        !code ||
        code.usedAt ||
        code.expiresAt.getTime() <= usedAt.getTime()
      ) {
        return false;
      }
      code.usedAt = usedAt;
      return true;
    },
    async createRefreshToken(input) {
      refreshTokens.set(input.tokenHash, { ...input });
      return { ...input };
    },
    async findRefreshTokenByHash(tokenHash) {
      const token = refreshTokens.get(tokenHash);
      return token ? { ...token } : null;
    },
    async rotateRefreshToken(tokenHash, rotatedAt, nextToken) {
      const token = refreshTokens.get(tokenHash);
      if (
        !token ||
        token.rotatedAt ||
        token.revokedAt ||
        token.expiresAt.getTime() <= rotatedAt.getTime()
      ) {
        return false;
      }
      token.rotatedAt = rotatedAt;
      refreshTokens.set(nextToken.tokenHash, { ...nextToken });
      return true;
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
    async updateConsentScope(consentId, userId, scope) {
      const consent = consents.get(consentId);
      if (!consent || consent.userId !== userId || consent.revokedAt) {
        return null;
      }
      consent.scope = scope;
      for (const token of refreshTokens.values()) {
        if (
          token.clientId === consent.clientId &&
          token.userId === userId &&
          token.resource === consent.resource &&
          !token.revokedAt &&
          !token.rotatedAt
        ) {
          token.scope = scope;
        }
      }
      return { ...consent };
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
