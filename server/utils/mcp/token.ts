import { SignJWT, jwtVerify } from "jose";

import type { McpScope } from "./metadata";
import { parseScopes, requireMcpScope } from "./scope";

type SignMcpAccessTokenPayload = {
  issuer: string;
  subject: string;
  audience: string;
  scopes: readonly McpScope[];
  clientId: string;
  tokenId: string;
  expiresInSeconds: number;
};

type VerifyMcpAccessTokenOptions = {
  issuer: string;
  audience: string;
  secret: string;
  requiredScope?: McpScope;
};

export type McpAccessTokenClaims = {
  sub: string;
  aud: string | string[];
  iss: string;
  scope: string;
  client_id: string;
  jti: string;
  exp: number;
  iat: number;
};

function jwtSecret(secret: string) {
  return new TextEncoder().encode(secret);
}

export async function signMcpAccessToken(
  payload: SignMcpAccessTokenPayload,
  secret: string,
) {
  const now = Math.floor(Date.now() / 1000);

  return new SignJWT({
    scope: payload.scopes.join(" "),
    client_id: payload.clientId,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(payload.issuer)
    .setSubject(payload.subject)
    .setAudience(payload.audience)
    .setJti(payload.tokenId)
    .setIssuedAt(now)
    .setExpirationTime(now + payload.expiresInSeconds)
    .sign(jwtSecret(secret));
}

export async function verifyMcpAccessToken(
  token: string,
  options: VerifyMcpAccessTokenOptions,
) {
  const { payload } = await jwtVerify(token, jwtSecret(options.secret), {
    issuer: options.issuer,
    audience: options.audience,
  });

  if (
    typeof payload.sub !== "string" ||
    typeof payload.iss !== "string" ||
    typeof payload.scope !== "string" ||
    typeof payload.client_id !== "string" ||
    typeof payload.jti !== "string" ||
    typeof payload.exp !== "number" ||
    typeof payload.iat !== "number"
  ) {
    throw new Error("Invalid MCP access token claims");
  }

  const claims = payload as McpAccessTokenClaims;
  if (options.requiredScope) {
    requireMcpScope(parseScopes(claims.scope), options.requiredScope);
  }

  return claims;
}
