import { createId } from "@paralleldrive/cuid2";

import * as tokenConnectionRepo from "#server/repositories/analytics-token-connection.repo";
import * as gaConnectionRepo from "#server/repositories/ga-connection.repo";
import * as analyticsDailyRepo from "#server/repositories/analytics-daily.repo";
import * as searchOpportunityRepo from "#server/repositories/search-opportunity.repo";
import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import { componentLogger } from "#server/infra/logger";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  createGaOAuthState,
  getGaOAuthClient,
  verifyGaOAuthState,
} from "#server/utils/ga-oauth";
import { enqueueGaBackfill } from "#server/utils/ga-sync";
import {
  encryptToken,
  isGoogleOAuthConfigured,
} from "#server/utils/google-oauth";
import type {
  AnalyticsProviderId,
  AnalyticsTokenProviderId,
} from "~~/shared/utils/analytics-sources";
import type { OAuthLocale } from "~~/shared/utils/oauth-locale";

import { backfillWindows, todayInZone } from "./sync";
import {
  pruneAbandonedGaConnections,
  pruneAbandonedTokenConnections,
  releaseGaConnections,
  mayRevokeGrant,
  revokeTokens,
} from "./grants";
import { analyticsMessageData, ANALYTICS_MESSAGES } from "./messages";
import {
  isAnySourceConfigured,
  isSourceConfigured,
  providerOfTokenConnection,
} from "./access";
import {
  analyticsAccessOfSource,
  analyticsConnectDisabled,
  assertMayConnectAnalytics,
  mayConnectAnalytics,
} from "./connect-access";
import { analyticsError, throwTokenSourceError } from "./errors";
import { gateOfSource } from "./gate";
import { createGoogleProvider } from "./providers/google";
import { analyticsSource } from "./providers/registry";
import { sourceFields } from "./read";
import { listTokenConnectionSites } from "./token-connections";
import {
  GA_DEFAULT_BACKFILL_MONTHS,
  GA_MAX_BACKFILL_MONTHS,
  GA_OAUTH_SCOPES,
  GA_SCOPE,
} from "./ga-fields";
import {
  GaClientError,
  getGaTransport,
  type GaPropertySummary,
} from "./ga-transport";

const log = componentLogger("gaConnect");

export type GaOauthCallbackResult =
  | {
      kind: "missing-refresh-token" | "missing-scope";
      projectCuid: string;
      returnTo?: "settings-integrations";
    }
  | {
      kind: "connected";
      projectCuid: string;
      connectionId: number;
      returnTo?: "settings-integrations";
    };

function notConfigured(): ServiceError {
  return new ServiceError(
    503,
    "Google Analytics is not configured on this instance",
    { code: "analytics_not_configured" },
  );
}

/**
 * The URL of the analytics consent. Only the read-only analytics scope and the
 * account e-mail are asked for, and `include_granted_scopes` is left off, so
 * the grant never carries the Search Console scope along and a Search Console
 * user is never asked for analytics access.
 */
export async function startGaOauth(
  userId: string,
  projectCuid: string,
  options: {
    returnTo?: "settings-integrations";
    locale?: OAuthLocale;
    /** The value of the browser's sign-in cookie, carried in the state. */
    nonce?: string;
  } = {},
): Promise<string> {
  await requireProjectAccess(userId, projectCuid, "google.connect");
  await assertMayConnectAnalytics(userId, { projectCuid });
  if (!isGoogleOAuthConfigured()) throw notConfigured();

  // Consents nobody finished must not keep refresh tokens around.
  await pruneAbandonedGaConnections(userId).catch((error) =>
    log.warn({ err: error }, "could not prune abandoned analytics consents"),
  );

  const client = await getGaOAuthClient();
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: false,
    state: createGaOAuthState(projectCuid, options),
    scope: [...GA_OAUTH_SCOPES],
  });
}

/** Never logs or returns a raw token. */
export async function completeGaOauth(
  userId: string,
  state: string,
  code: string,
  userEmail: string,
): Promise<GaOauthCallbackResult> {
  const { projectCuid, returnTo } = verifyGaOAuthState(state);
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "google.connect",
  );

  // A state issued while connecting was allowed connects nothing afterwards.
  await assertMayConnectAnalytics(userId, { projectCuid: project.cuid });

  const oauthClient = await getGaOAuthClient();
  const { tokens } = await oauthClient.getToken(code);

  if (!tokens.access_token || !tokens.refresh_token) {
    return {
      kind: "missing-refresh-token",
      projectCuid: project.cuid,
      returnTo,
    };
  }
  const scopes = (tokens.scope ?? "").split(/\s+/).filter(Boolean);
  // A sensitive scope can be left unticked on the consent screen.
  if (!scopes.includes(GA_SCOPE)) {
    // The tokens are not stored. Revoking them ends the user's whole grant, so
    // it only happens when nothing else of this user depends on it.
    if (await mayRevokeGrant(userId, [])) {
      await revokeTokens({
        accessTokenEncrypted: await encryptToken(tokens.access_token),
        refreshTokenEncrypted: await encryptToken(tokens.refresh_token),
      });
    }
    return { kind: "missing-scope", projectCuid: project.cuid, returnTo };
  }

  const connection = await gaConnectionRepo.insert({
    cuid: createId(),
    userId,
    googleAccountEmail: userEmail,
    accessTokenEncrypted: await encryptToken(tokens.access_token),
    refreshTokenEncrypted: await encryptToken(tokens.refresh_token),
    scopes,
    expiresAt: new Date(tokens.expiry_date ?? Date.now() + 3600_000),
  });
  if (!connection) {
    throw new ServiceError(500, "Failed to save Google Analytics connection");
  }

  return {
    kind: "connected",
    projectCuid: project.cuid,
    connectionId: connection.id,
    returnTo,
  };
}

function mapTransportError(error: unknown): never {
  if (error instanceof GaClientError) {
    if (error.code === "AUTH_ERROR") {
      throw new ServiceError(
        422,
        "Google authorization expired. Reconnect Google Analytics.",
        { code: "analytics_reauth_required" },
      );
    }
    if (
      error.code === "PERMISSION_ERROR" ||
      error.code === "PROPERTY_NOT_FOUND"
    ) {
      throw new ServiceError(
        422,
        "The Google account has no access to this analytics property",
        { code: "analytics_property_not_accessible" },
      );
    }
    if (error.code === "QUOTA_ERROR") {
      throw new ServiceError(
        429,
        ANALYTICS_MESSAGES.quotaExceeded.en,
        analyticsMessageData("quotaExceeded", "analytics_quota_exceeded"),
      );
    }
    if (error.code === "RATE_LIMIT") {
      throw new ServiceError(
        429,
        ANALYTICS_MESSAGES.rateLimited.en,
        analyticsMessageData("rateLimited", "analytics_rate_limited"),
      );
    }
  }
  throw error;
}

/**
 * The sites a connection can read. For Google also under its old name,
 * `properties`.
 */
export async function listConnectionSites(
  userId: string,
  connectionId: number,
  provider: AnalyticsProviderId = "google",
) {
  if (analyticsSource(provider).auth === "token") {
    const { sites } = await listTokenConnectionSites(
      userId,
      connectionId,
      provider as AnalyticsTokenProviderId,
    );
    return { provider, sites };
  }
  const connection = await gaConnectionRepo.findById(connectionId);
  if (!connection || connection.userId !== userId) {
    throw new ServiceError(404, "Analytics connection not found");
  }
  try {
    const transport = await getGaTransport(connection);
    const properties: GaPropertySummary[] = await transport.listProperties();
    return {
      provider,
      properties,
      sites: properties.map((property) => ({
        siteId: property.propertyId,
        siteName: property.propertyName,
        accountName: property.accountName,
        accountId: property.accountId,
        currency: null,
        timeZone: null,
      })),
    };
  } catch (error) {
    mapTransportError(error);
  }
}

export type ConnectAnalyticsSourceInput = {
  provider?: AnalyticsProviderId;
  /** The connection of the source; `gaConnectionId` is its Google name. */
  connectionId?: number;
  gaConnectionId?: number;
  /** The site at the source; `propertyId` is its Google name. */
  siteId?: string;
  propertyId?: string;
  backfillMonths?: number;
  reconnect?: boolean;
  replaceStoredData?: boolean;
  /** For sources that do not say which zone a site uses. */
  timeZone?: string;
};

/** The chosen connection, checked to be the user's, and a way to ask it. */
async function resolveConnection(
  userId: string,
  provider: AnalyticsProviderId,
  connectionId: number,
) {
  const notFound = () =>
    new ServiceError(404, "Analytics connection not found");
  const source = analyticsSource(provider);
  if (source.auth === "oauth") {
    const connection = await gaConnectionRepo.findByIdForUser(
      connectionId,
      userId,
    );
    if (!connection) throw notFound();
    return {
      source,
      gaConnectionId: connection.id,
      tokenConnectionId: null,
      baseUrl: null,
      async getSite(siteId: string) {
        try {
          const transport = await getGaTransport(connection);
          return await createGoogleProvider(transport).getSite(siteId);
        } catch (error) {
          mapTransportError(error);
        }
      },
      clearReauth: () => gaConnectionRepo.clearReauthRequired(connection.id),
    };
  }
  const connection = await tokenConnectionRepo.findByIdForUser(
    connectionId,
    userId,
  );
  if (!connection || connection.provider !== provider) throw notFound();
  return {
    source,
    gaConnectionId: null,
    tokenConnectionId: connection.id,
    baseUrl: connection.baseUrl,
    async getSite(siteId: string) {
      try {
        const client = await providerOfTokenConnection(connection);
        return await client.getSite(siteId);
      } catch (error) {
        throwTokenSourceError(error, source.name, "use");
      }
    },
    clearReauth: () => tokenConnectionRepo.clearReauthRequired(connection.id),
  };
}

/**
 * "Erneut abrufen": the bound, working source again over the same connection.
 * Allowed without the right to connect, because nothing new is connected.
 */
async function isRefetchOfBoundSource(
  projectId: number,
  input: ConnectAnalyticsSourceInput,
): Promise<boolean> {
  if (!input.reconnect) return false;
  const row =
    await analyticsSourceRepo.findByProjectIdWithConnection(projectId);
  if (!row || row.disconnectedAt || gateOfSource(row) !== "ok") return false;
  return (
    (input.provider ?? "google") === row.provider &&
    (input.siteId ?? input.propertyId) === row.siteId &&
    (input.connectionId ?? input.gaConnectionId) ===
      (row.gaConnectionId ?? row.tokenConnectionId) &&
    // Another zone would replace the stored days.
    (!input.timeZone || input.timeZone === row.timeZone)
  );
}

/** Binds one site of one source to the project and queues the backfill. */
export async function connectAnalyticsSource(
  userId: string,
  projectCuid: string,
  input: ConnectAnalyticsSourceInput,
) {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "google.connect",
  );
  if (
    !(await mayConnectAnalytics(userId)) &&
    !(await isRefetchOfBoundSource(project.id, input))
  ) {
    throw analyticsConnectDisabled();
  }
  const provider = input.provider ?? "google";
  const connectionId = input.connectionId ?? input.gaConnectionId;
  const siteId = input.siteId ?? input.propertyId;
  if (!connectionId) {
    throw new ServiceError(404, "Analytics connection not found");
  }

  const connection = await resolveConnection(userId, provider, connectionId);
  const { source } = connection;
  if (!siteId || !source.siteIdPattern.test(siteId)) {
    throw analyticsError(400, "analytics_site_invalid", "siteInvalid", {
      source: source.name,
    });
  }
  if (source.needsTimeZone && !input.timeZone) {
    throw analyticsError(
      400,
      "analytics_time_zone_required",
      "timeZoneRequired",
    );
  }

  const details = await connection.getSite(siteId);

  const existing = await analyticsSourceRepo.findByProjectId(project.id);
  const backfillMonths = Math.min(
    input.backfillMonths || GA_DEFAULT_BACKFILL_MONTHS,
    GA_MAX_BACKFILL_MONTHS,
  );
  // The same site of the same source and instance: its stored days go on.
  const sameSite =
    existing !== null &&
    existing.provider === provider &&
    existing.siteId === siteId &&
    existing.baseUrl === connection.baseUrl;

  if (existing && !existing.disconnectedAt) {
    if (!input.reconnect) {
      throw new ServiceError(409, "Analytics is already connected", {
        code: "analytics_already_connected",
      });
    }
    if (!sameSite) {
      throw new ServiceError(
        409,
        "Disconnect analytics before choosing another source or site",
        { code: "analytics_property_change" },
      );
    }
  }

  let target = existing;
  if (existing && !sameSite) {
    // A kept archive belongs to the old site; it is replaced only when the
    // user says so. Numbers of two sources are never mixed.
    const bounds = await analyticsDailyRepo.dateBounds(existing.id);
    if (bounds && !input.replaceStoredData) {
      throw new ServiceError(
        409,
        "Stored analytics days of the previous source or site exist",
        { code: "analytics_data_exists", from: bounds.first, to: bounds.last },
      );
    }
    await analyticsSourceRepo.deleteByProjectIdReturning(project.id);
    target = null;
  }

  const timeZone = source.needsTimeZone
    ? input.timeZone!
    : (details.timeZone ?? input.timeZone ?? null);
  const newZone =
    target !== null && source.needsTimeZone && target.timeZone !== timeZone;
  // The days of the old zone are replaced, so this asks like a site change.
  if (newZone && !input.replaceStoredData) {
    const bounds = await analyticsDailyRepo.dateBounds(target!.id);
    if (bounds) {
      const { code, messages } = analyticsMessageData(
        "timeZoneReplacesData",
        "analytics_data_exists",
      );
      throw new ServiceError(409, messages.en, {
        code,
        messages,
        from: bounds.first,
        to: bounds.last,
      });
    }
  }

  // The user is connecting right now: whatever reconnect mark the connection
  // carried is stale.
  await connection.clearReauth();

  const previousGaConnectionId = existing?.gaConnectionId ?? null;
  const previousTokenConnectionId = existing?.tokenConnectionId ?? null;

  const values = {
    provider,
    gaConnectionId: connection.gaConnectionId,
    tokenConnectionId: connection.tokenConnectionId,
    baseUrl: connection.baseUrl,
    siteId,
    siteName: details.siteName,
    accountName: details.accountName,
    currency: details.currency,
    timeZone,
    backfillMonths,
    backfillStatus: "queued",
    lastSyncStatus: "queued",
    disconnectedAt: null,
  };

  const row = target
    ? await analyticsSourceRepo.updateSource(target.id, values)
    : await analyticsSourceRepo.insertSource({
        cuid: createId(),
        projectId: project.id,
        ...values,
      });
  if (!row) {
    throw new ServiceError(500, "Failed to save the analytics source");
  }

  // The stored days were cut in the old zone: the backfill must not skip them.
  // Days older than it reaches stay, as they cannot be fetched again. Only
  // once the new zone is saved: a running sync compares against it.
  if (newZone) {
    const [oldest] = backfillWindows(new Date(), backfillMonths, timeZone);
    await analyticsDailyRepo.deleteRowsFrom(row.id, oldest!.from);
  }

  // A reconnect leaves the old consent or token behind, and abandoned ones of
  // earlier attempts never got a site. Neither may be kept.
  try {
    if (
      previousGaConnectionId &&
      previousGaConnectionId !== connection.gaConnectionId
    ) {
      const stillUsed = await analyticsSourceRepo.findByConnectionIds([
        previousGaConnectionId,
      ]);
      const previous = stillUsed.length
        ? null
        : await gaConnectionRepo.findByIdForUser(
            previousGaConnectionId,
            userId,
          );
      if (previous) await releaseGaConnections(userId, [previous]);
    }
    if (
      previousTokenConnectionId &&
      previousTokenConnectionId !== connection.tokenConnectionId
    ) {
      await tokenConnectionRepo.deleteUnusedByIds(
        [previousTokenConnectionId],
        userId,
      );
    }
    await pruneAbandonedGaConnections(userId, {
      excludeIds: connection.gaConnectionId ? [connection.gaConnectionId] : [],
    });
    await pruneAbandonedTokenConnections(userId);
  } catch (error) {
    log.warn({ err: error }, "could not clean up old analytics connections");
  }

  // The backfill resumes: months that are already stored are not fetched again.
  await enqueueGaBackfill({
    analyticsSourceId: row.id,
    projectId: project.id,
  });

  return {
    provider,
    gaPropertyId: row.id,
    gaPropertyCuid: row.cuid,
    message: "Backfill queued",
  };
}

/**
 * Removes the connection. `deleteData: false` keeps the property row with
 * `disconnected_at` set so the stored days stay readable; `true` deletes the
 * row and the hypertables follow by cascade. Either way the tokens go when no
 * other project uses the connection. The grant is revoked at Google only when
 * nothing else of the user depends on it.
 */
export async function disconnectProjectAnalytics(args: {
  userId: string;
  projectCuid: string;
  deleteData: boolean;
}) {
  const project = await requireProjectAccess(
    args.userId,
    args.projectCuid,
    "google.connect",
  );
  const property = await analyticsSourceRepo.findByProjectIdWithConnection(
    project.id,
  );
  if (!property) {
    throw new ServiceError(404, "Analytics is not connected", {
      code: "analytics_not_connected",
    });
  }

  const connection = property.gaConnection;
  let connectionOrphaned = false;
  if (connection) {
    const users = await analyticsSourceRepo.findByConnectionIds([
      connection.id,
    ]);
    connectionOrphaned = users.every((row) => row.id === property.id);
  }

  if (args.deleteData) {
    await analyticsSourceRepo.deleteByProjectIdReturning(project.id);
  } else {
    await analyticsSourceRepo.updateSource(property.id, {
      disconnectedAt: new Date(),
      gaConnectionId: null,
      tokenConnectionId: null,
    });
  }

  // The page ranking of RANKH-66 stands on the analytics numbers. Without a
  // connection it must show nothing, whether or not the stored days stay.
  await searchOpportunityRepo.deleteForProject(project.id);

  // Tokens go when no other project uses the connection. The grant at Google
  // is revoked only when nothing else of the user depends on it (shared with
  // Search Console); the release decides, with the tokens still in hand.
  let deletedConnection = false;
  let revoked = false;
  if (connection && connectionOrphaned) {
    const released = await releaseGaConnections(args.userId, [connection]);
    deletedConnection = released.deleted > 0;
    revoked = released.revoked;
  }
  if (property.tokenConnectionId) {
    // Only while no other project uses it.
    deletedConnection =
      (await tokenConnectionRepo.deleteUnusedByIds(
        [property.tokenConnectionId],
        args.userId,
      )) > 0;
  }
  await pruneAbandonedGaConnections(args.userId).catch((error) =>
    log.warn({ err: error }, "could not prune abandoned analytics consents"),
  );

  return {
    disconnected: true,
    dataDeleted: args.deleteData,
    deletedConnection,
    revoked,
  };
}

/** Everything the settings card shows. */
export async function getAnalyticsConnectionStatus(
  userId: string,
  projectCuid: string,
) {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const row = await analyticsSourceRepo.findByProjectIdWithConnection(
    project.id,
  );
  const access = await analyticsAccessOfSource(
    await mayConnectAnalytics(userId),
    row,
  );

  if (!row) {
    return {
      access,
      configured: isAnySourceConfigured(),
      status: "missing" as const,
      property: null,
      provider: null,
      providerName: null,
      capabilities: null,
      engagementBasis: null,
    };
  }

  const bounds = await analyticsDailyRepo.dateBounds(row.id);
  const today = todayInZone(new Date(), row.timeZone);
  const unmatched = bounds
    ? await analyticsDailyRepo.unmatchedSummary(row.id, bounds.first, today)
    : { count: 0, sessions: 0, totalSessions: 0 };
  const connection = row.gaConnection ?? row.tokenConnection;

  return {
    access,
    configured: isSourceConfigured(row.provider),
    status: gateOfSource(row),
    ...sourceFields(row.provider),
    property: {
      cuid: row.cuid,
      siteId: row.siteId,
      siteName: row.siteName,
      propertyId: row.siteId,
      propertyName: row.siteName,
      accountName: row.accountName,
      currency: row.currency,
      timeZone: row.timeZone,
      googleAccountEmail: row.gaConnection?.googleAccountEmail ?? null,
      connectionLabel: row.tokenConnection?.label ?? null,
      connectionId: connection?.id ?? null,
      /** Null for the hosted service and for Google. */
      baseUrl: row.tokenConnection?.baseUrl ?? null,
      /* Only storing a token moves `updated_at`; reauth marks leave it. */
      tokenStoredAt: row.tokenConnection?.updatedAt.toISOString() ?? null,
      backfillMonths: row.backfillMonths,
      backfillStatus: row.backfillStatus,
      lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
      lastSyncStatus: row.lastSyncStatus,
      lastSyncNotes: row.lastSyncNotes,
      disconnectedAt: row.disconnectedAt?.toISOString() ?? null,
      reauthRequiredAt: connection?.reauthRequiredAt?.toISOString() ?? null,
      dataFrom: bounds?.first ?? null,
      dataTo: bounds?.last ?? null,
      unmatchedLandingPages: unmatched.count,
      unmatchedSessions: unmatched.sessions,
      unmatchedShare:
        unmatched.totalSessions > 0
          ? unmatched.sessions / unmatched.totalSessions
          : 0,
    },
  };
}

/**
 * Called before a project is deleted: revokes the grant and deletes the tokens
 * of the project's analytics connection. Best effort and silent: it must never
 * keep a project from being deleted, and a project that does not exist is the
 * delete's own 404 to raise.
 */
export async function disconnectAnalyticsForProjectDelete(args: {
  projectCuid: string;
  userId: string;
}): Promise<void> {
  try {
    await disconnectProjectAnalytics({ ...args, deleteData: true });
  } catch (error) {
    if (error instanceof ServiceError && error.statusCode < 500) return;
    log.warn(
      { err: error },
      "could not clean up analytics before deleting the project",
    );
  }
}
