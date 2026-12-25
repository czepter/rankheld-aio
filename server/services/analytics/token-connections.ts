import { createId } from "@paralleldrive/cuid2";

import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import * as tokenConnectionRepo from "#server/repositories/analytics-token-connection.repo";
import type { AnalyticsTokenConnectionRow } from "#server/repositories/analytics-token-connection.repo";
import { componentLogger } from "#server/infra/logger";
import { ServiceError } from "#server/services/errors";
import { encryptToken } from "#server/utils/google-oauth";
import {
  ANALYTICS_PROVIDER_IDS,
  type AnalyticsHosting,
  type AnalyticsTokenProviderId,
} from "~~/shared/utils/analytics-sources";

import {
  isSourceConfigured,
  isTokenStorageConfigured,
  providerOfTokenConnection,
} from "./access";
import { assertMayConnectAnalytics } from "./connect-access";
import { analyticsError, throwTokenSourceError } from "./errors";
import { pruneAbandonedTokenConnections } from "./grants";
import { requeueGaBackfill } from "./jobs";
import { normalizeAnalyticsBaseUrl } from "./providers/base-url";
import { createTokenProvider } from "./providers/factory";
import { analyticsSource } from "./providers/registry";
import type { AnalyticsProvider, AnalyticsSite } from "./providers/types";

const log = componentLogger("analyticsTokenConnections");

/** The four sources, for the settings page. */
export function listAnalyticsProviders() {
  return {
    providers: ANALYTICS_PROVIDER_IDS.map((id) => {
      const source = analyticsSource(id);
      return {
        id: source.id,
        name: source.name,
        configured: isSourceConfigured(source.id),
        auth: source.auth,
        hosting: source.hosting,
        siteSelection: source.siteSelection,
        needsTimeZone: source.needsTimeZone,
        liveReports: source.liveReports,
        capabilities: source.capabilities,
        engagementBasis: source.engagementBasis,
        organicRule: source.organicRule,
      };
    }),
  };
}

/** What a connection looks like to its owner: never the token. */
function publicConnection(connection: AnalyticsTokenConnectionRow) {
  return {
    id: connection.id,
    provider: connection.provider,
    providerName: analyticsSource(connection.provider).name,
    label: connection.label,
    baseUrl: connection.baseUrl,
    hosting: (connection.baseUrl ? "own" : "cloud") as AnalyticsHosting,
    reauthRequiredAt: connection.reauthRequiredAt?.toISOString() ?? null,
  };
}

async function requireOwnConnection(userId: string, connectionId: number) {
  const connection = await tokenConnectionRepo.findByIdForUser(
    connectionId,
    userId,
  );
  // Someone else's connection and no connection answer alike.
  if (!connection) {
    throw new ServiceError(404, "Analytics connection not found");
  }
  return connection;
}

/**
 * One read with the token: the site list where the source has one, the typed
 * site otherwise. Returns the sites to choose from.
 */
async function verify(
  provider: AnalyticsProvider,
  selection: "list" | "typed",
  siteId: string | undefined,
  name: string,
): Promise<AnalyticsSite[]> {
  if (selection === "typed" && !siteId) {
    throw analyticsError(400, "analytics_site_required", "siteRequired", {
      source: name,
    });
  }
  try {
    return selection === "list"
      ? await provider.listSites()
      : [await provider.getSite(siteId!)];
  } catch (error) {
    throwTokenSourceError(error, name, "token");
  }
}

export type CreateTokenConnectionInput = {
  provider: AnalyticsTokenProviderId;
  hosting: AnalyticsHosting;
  baseUrl?: string;
  token: string;
  /** The typed site, where the source offers no list. */
  siteId?: string;
};

export async function createTokenConnection(
  userId: string,
  input: CreateTokenConnectionInput,
) {
  await assertMayConnectAnalytics(userId);
  const source = analyticsSource(input.provider);
  if (!isTokenStorageConfigured()) {
    throw analyticsError(
      422,
      "analytics_not_configured",
      "tokenStorageNotConfigured",
    );
  }
  let baseUrl: string | null;
  try {
    baseUrl = normalizeAnalyticsBaseUrl(
      input.provider,
      input.hosting,
      input.baseUrl,
    );
  } catch (error) {
    throwTokenSourceError(error, source.name, "token");
  }
  // What the address turned out to be, whatever was ticked.
  const hosting: AnalyticsHosting =
    baseUrl === null ? "cloud" : input.hosting === "own" ? "own" : "cloud";
  const selection = source.siteSelection[hosting] ?? "list";

  const provider = createTokenProvider({
    provider: input.provider,
    baseUrl,
    token: input.token,
    budgetKey: `user:${userId}`,
  });
  const sites = await verify(provider, selection, input.siteId, source.name);

  await pruneAbandonedTokenConnections(userId).catch((error) =>
    log.warn({ err: error }, "could not prune unused analytics tokens"),
  );
  const connection = await tokenConnectionRepo.insert({
    cuid: createId(),
    userId,
    provider: input.provider,
    baseUrl,
    label: baseUrl
      ? baseUrl.replace(/^https:\/\//, "")
      : `${source.name} Cloud`,
    tokenEncrypted: await encryptToken(input.token),
  });
  if (!connection) {
    throw new ServiceError(500, "Failed to save the analytics connection");
  }
  return {
    ...publicConnection(connection),
    siteSelection: selection,
    sites,
  };
}

export async function listTokenConnections(userId: string) {
  const connections = await tokenConnectionRepo.listByUser(userId);
  return { connections: connections.map(publicConnection) };
}

/** The sites a stored connection can read; empty where the site is typed. */
export async function listTokenConnectionSites(
  userId: string,
  connectionId: number,
  provider: AnalyticsTokenProviderId,
): Promise<{ sites: AnalyticsSite[] }> {
  const connection = await requireOwnConnection(userId, connectionId);
  if (connection.provider !== provider) {
    throw new ServiceError(404, "Analytics connection not found");
  }
  const source = analyticsSource(provider);
  const hosting = connection.baseUrl ? "own" : "cloud";
  if (source.siteSelection[hosting] === "typed") return { sites: [] };
  try {
    const client = await providerOfTokenConnection(connection);
    return { sites: await client.listSites() };
  } catch (error) {
    throwTokenSourceError(error, source.name, "use");
  }
}

/**
 * Replaces an expired token. The sources bound to the connection fetch the
 * days they missed.
 */
export async function replaceConnectionToken(
  userId: string,
  connectionId: number,
  input: { token: string },
) {
  const connection = await requireOwnConnection(userId, connectionId);
  await assertMayConnectAnalytics(userId);
  const source = analyticsSource(connection.provider);
  const bound = await analyticsSourceRepo.findByTokenConnectionId(
    connection.id,
  );
  const hosting = connection.baseUrl ? "own" : "cloud";
  const provider = createTokenProvider({
    provider: connection.provider,
    baseUrl: connection.baseUrl,
    token: input.token,
    budgetKey: String(connection.id),
  });
  // Without a site to read and no list, the next sync is the check.
  const selection = source.siteSelection[hosting] ?? "list";
  if (selection === "list" || bound[0]) {
    await verify(provider, selection, bound[0]?.siteId, source.name);
  }

  await tokenConnectionRepo.replaceToken(
    connection.id,
    userId,
    await encryptToken(input.token),
  );
  for (const row of bound) {
    if (!row.disconnectedAt) await requeueGaBackfill(row);
  }
  return publicConnection({ ...connection, reauthRequiredAt: null });
}
