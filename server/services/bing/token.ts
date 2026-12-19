import { randomUUID } from "node:crypto";

import { getRedis } from "#server/infra/redis";
import { componentLogger } from "#server/infra/logger";
import * as bingConnectionRepo from "#server/repositories/bing-connection.repo";
import { BingClientError } from "#server/services/bing/errors";
import {
  BING_HTTP_TIMEOUT_MS,
  BING_TOKEN_REFRESH_MARGIN_SECONDS,
} from "#server/services/bing/limits";
import {
  createBingTransport,
  requestBingToken,
} from "#server/services/bing/transport";
import type {
  BingTokenResponse,
  BingTransport,
  BingTransportMethod,
} from "#server/services/bing/types";
import { decryptToken, encryptToken } from "#server/utils/google-oauth";
import { getBingRedirectUri } from "#server/utils/bing-oauth";

import { assertBingConfigured } from "./config";

const log = componentLogger("bing");

/**
 * A rotated refresh token used twice would burn the connection, so the lock
 * must outlive the slowest holder: the token POST plus the reads and writes
 * around it. Waiters give the holder at least as long as that POST.
 */
const REFRESH_LOCK_TTL_SECONDS = BING_HTTP_TIMEOUT_MS / 1000 + 60;
const REFRESH_WAIT_MS = BING_HTTP_TIMEOUT_MS + 10_000;
const REFRESH_POLL_MS = 250;

const RELEASE_LOCK_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0
`;

type TokenConnection = Pick<
  bingConnectionRepo.BingConnectionRow,
  "id" | "accessTokenEncrypted" | "refreshTokenEncrypted" | "expiresAt"
>;

type TokenDeps = { sleep: (ms: number) => Promise<void> };

let deps: TokenDeps = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** Tests skip the real waiting; call with nothing to restore it. */
export function __setBingTokenDepsForTests(next?: Partial<TokenDeps>): void {
  deps = {
    sleep: next?.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
  };
}

function clientCredentials(): { client_id: string; client_secret: string } {
  assertBingConfigured();
  return {
    client_id: process.env.BING_CLIENT_ID!,
    client_secret: process.env.BING_CLIENT_SECRET!,
  };
}

function isFresh(connection: Pick<TokenConnection, "expiresAt">): boolean {
  return (
    connection.expiresAt.getTime() - Date.now() >
    BING_TOKEN_REFRESH_MARGIN_SECONDS * 1000
  );
}

/** Exchanges the authorization code. Tokens stay in memory, never in a log. */
export async function exchangeCode(code: string): Promise<BingTokenResponse> {
  return requestBingToken({
    ...clientCredentials(),
    code,
    grant_type: "authorization_code",
    redirect_uri: getBingRedirectUri(),
  });
}

async function releaseLock(lockKey: string, token: string): Promise<void> {
  try {
    await getRedis().eval(RELEASE_LOCK_SCRIPT, 1, lockKey, token);
  } catch {
    // The lock expires on its own after the TTL.
  }
}

export type RefreshOptions = {
  /** The access token Bing just refused; a stored token equal to it is not reused. */
  rejectedAccessToken?: string;
  /** Refresh even when the stored token still looks fresh. */
  force?: boolean;
};

/** True when the stored token is usable and is not the one Bing refused. */
async function isUsable(
  row: Pick<TokenConnection, "expiresAt" | "accessTokenEncrypted">,
  options: RefreshOptions,
): Promise<string | null> {
  if (options.force || !isFresh(row)) return null;
  const token = await decryptToken(row.accessTokenEncrypted);
  return token === options.rejectedAccessToken ? null : token;
}

/** Waits for the lock holder to write a fresher token, up to the holder's HTTP timeout. */
async function waitForFreshToken(
  connection: TokenConnection,
  options: RefreshOptions,
): Promise<string> {
  let waited = 0;
  while (waited < REFRESH_WAIT_MS) {
    await deps.sleep(REFRESH_POLL_MS);
    waited += REFRESH_POLL_MS;
    const row = await bingConnectionRepo.findById(connection.id);
    const token = row ? await isUsable(row, options) : null;
    if (token) return token;
  }
  throw new BingClientError("RATE_LIMIT", "token");
}

/**
 * Refreshes the access token under a per-connection Redis lock and writes the
 * result back: the new access token and expiry always, the refresh token only
 * when Bing rotated it. A caller that does not get the lock waits for the
 * holder instead of refreshing a second time.
 */
export async function refreshAccessToken(
  connection: TokenConnection,
  options: RefreshOptions = {},
): Promise<string> {
  const lockKey = `bing-refresh-lock:${connection.id}`;
  const lockToken = randomUUID();

  let acquired: string | null;
  try {
    acquired = await getRedis().set(
      lockKey,
      lockToken,
      "EX",
      REFRESH_LOCK_TTL_SECONDS,
      "NX",
    );
  } catch {
    throw new BingClientError("TRANSIENT", "token");
  }
  if (acquired !== "OK") return waitForFreshToken(connection, {
      rejectedAccessToken: options.rejectedAccessToken,
    });

  try {
    // Another worker may have refreshed between our read and the lock.
    const current = await bingConnectionRepo.findById(connection.id);
    const reusable = current ? await isUsable(current, options) : null;
    if (reusable) return reusable;
    const source = current ?? connection;

    const response = await requestBingToken({
      ...clientCredentials(),
      grant_type: "refresh_token",
      refresh_token: await decryptToken(source.refreshTokenEncrypted),
    });

    await bingConnectionRepo.updateTokens(connection.id, {
      accessTokenEncrypted: await encryptToken(response.accessToken),
      ...(response.refreshToken
        ? { refreshTokenEncrypted: await encryptToken(response.refreshToken) }
        : {}),
      expiresAt: new Date(Date.now() + response.expiresInSeconds * 1000),
      ...(response.scope
        ? { scopes: response.scope.split(/[\s,]+/).filter(Boolean) }
        : {}),
    });
    log.info(
      { connectionId: connection.id, rotated: response.refreshToken !== null },
      "bing access token refreshed",
    );
    return response.accessToken;
  } finally {
    await releaseLock(lockKey, lockToken);
  }
}

/** The stored access token while it has more than 120 s left, else a fresh one. */
export async function getValidAccessToken(
  connection: TokenConnection,
): Promise<string> {
  if (isFresh(connection)) return decryptToken(connection.accessTokenEncrypted);
  return refreshAccessToken(connection);
}

/**
 * A real transport for the connection, with a valid token behind it. A call
 * Bing answers with an auth error is retried once on a forced refresh, so a
 * token revoked before its expiry does not flag a connection whose refresh
 * token still works.
 */
export async function createBingTransportForConnection(
  connection: TokenConnection,
): Promise<BingTransport> {
  let accessToken = await getValidAccessToken(connection);
  let inner = createBingTransport({ accessToken, connectionId: connection.id });
  const wrapped: Record<string, unknown> = {};
  for (const key of Object.keys(inner) as BingTransportMethod[]) {
    wrapped[key] = async (...args: unknown[]) => {
      const run = (): Promise<unknown> =>
        (inner[key] as (...a: unknown[]) => Promise<unknown>)(...args);
      try {
        return await run();
      } catch (error) {
        if (!(error instanceof BingClientError && error.code === "AUTH_ERROR")) {
          throw error;
        }
        const row = await bingConnectionRepo.findById(connection.id);
        if (!row) throw error;
        accessToken = await refreshAccessToken(row, {
          rejectedAccessToken: accessToken,
        });
        inner = createBingTransport({
          accessToken,
          connectionId: connection.id,
        });
        return run();
      }
    };
  }
  return wrapped as unknown as BingTransport;
}
