import { createId } from "@paralleldrive/cuid2";

import * as gaConnectionRepo from "#server/repositories/ga-connection.repo";
import * as analyticsDailyRepo from "#server/repositories/analytics-daily.repo";
import * as searchOpportunityRepo from "#server/repositories/search-opportunity.repo";
import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import { componentLogger } from "#server/infra/logger";
import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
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
import { todayInZone } from "./sync";
import {
  pruneAbandonedGaConnections,
  releaseGaConnections,
  mayRevokeGrant,
  revokeTokens,
} from "./grants";
import { analyticsMessageData, ANALYTICS_MESSAGES } from "./messages";
import { gateOfProperty } from "./gate";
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
  options: { returnTo?: "settings-integrations" } = {},
): Promise<string> {
  await requireOwnedProject(userId, projectCuid);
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
  const project = await requireOwnedProject(userId, projectCuid);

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

/** The analytics properties the connection's Google account can read. */
export async function listGaConnectionProperties(
  userId: string,
  connectionId: number,
): Promise<{ properties: GaPropertySummary[] }> {
  const connection = await gaConnectionRepo.findById(connectionId);
  if (!connection || connection.userId !== userId) {
    throw new ServiceError(404, "Analytics connection not found");
  }
  try {
    const transport = await getGaTransport(connection);
    return { properties: await transport.listProperties() };
  } catch (error) {
    mapTransportError(error);
  }
}

export type ConnectGaPropertyInput = {
  gaConnectionId: number;
  propertyId: string;
  backfillMonths?: number;
  reconnect?: boolean;
  replaceStoredData?: boolean;
};

/** Binds one analytics property to the project and queues the backfill. */
export async function connectGaProperty(
  userId: string,
  projectCuid: string,
  input: ConnectGaPropertyInput,
) {
  const project = await requireOwnedProject(userId, projectCuid);

  const connection = await gaConnectionRepo.findByIdForUser(
    input.gaConnectionId,
    userId,
  );
  if (!connection)
    throw new ServiceError(404, "Analytics connection not found");

  let details;
  try {
    const transport = await getGaTransport(connection);
    details = await transport.getProperty(input.propertyId);
  } catch (error) {
    mapTransportError(error);
  }

  const existing = await analyticsSourceRepo.findByProjectId(project.id);
  const backfillMonths = Math.min(
    input.backfillMonths || GA_DEFAULT_BACKFILL_MONTHS,
    GA_MAX_BACKFILL_MONTHS,
  );

  if (existing && !existing.disconnectedAt) {
    if (!input.reconnect) {
      throw new ServiceError(409, "Google Analytics already connected", {
        code: "analytics_already_connected",
      });
    }
    if (existing.siteId !== input.propertyId) {
      throw new ServiceError(
        409,
        "Disconnect Google Analytics before choosing another property",
        { code: "analytics_property_change" },
      );
    }
  }

  let target = existing;
  if (existing && existing.siteId !== input.propertyId) {
    // A kept archive belongs to the old property; it is replaced only when the
    // user says so.
    const bounds = await analyticsDailyRepo.dateBounds(existing.id);
    if (bounds && !input.replaceStoredData) {
      throw new ServiceError(
        409,
        "Stored analytics days of the previous property exist",
        { code: "analytics_data_exists", from: bounds.first, to: bounds.last },
      );
    }
    await analyticsSourceRepo.deleteByProjectIdReturning(project.id);
    target = null;
  }

  // The user is connecting right now: whatever reconnect mark the connection
  // carried is stale.
  await gaConnectionRepo.clearReauthRequired(connection.id);

  const previousConnectionId = target?.gaConnectionId ?? null;

  const values = {
    gaConnectionId: connection.id,
    provider: "google" as const,
    siteId: input.propertyId,
    siteName: details.propertyName,
    accountName: details.accountName,
    currency: details.currency,
    timeZone: details.timeZone,
    backfillMonths,
    backfillStatus: "queued",
    lastSyncStatus: "queued",
    disconnectedAt: null,
  };

  const property = target
    ? await analyticsSourceRepo.updateSource(target.id, values)
    : await analyticsSourceRepo.insertSource({
        cuid: createId(),
        projectId: project.id,
        ...values,
      });
  if (!property) {
    throw new ServiceError(500, "Failed to save the analytics property");
  }

  // A reconnect leaves the old consent behind, and abandoned consents of
  // earlier attempts never got a property. Neither may keep a refresh token.
  try {
    if (previousConnectionId && previousConnectionId !== connection.id) {
      const stillUsed = await analyticsSourceRepo.findByConnectionIds([
        previousConnectionId,
      ]);
      const previous = stillUsed.length
        ? null
        : await gaConnectionRepo.findByIdForUser(previousConnectionId, userId);
      if (previous) await releaseGaConnections(userId, [previous]);
    }
    await pruneAbandonedGaConnections(userId, { excludeIds: [connection.id] });
  } catch (error) {
    log.warn({ err: error }, "could not clean up old analytics connections");
  }

  // The backfill resumes: months that are already stored are not fetched again.
  await enqueueGaBackfill({
    analyticsSourceId: property.id,
    projectId: project.id,
  });

  return {
    gaPropertyId: property.id,
    gaPropertyCuid: property.cuid,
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
  const project = await requireOwnedProject(args.userId, args.projectCuid);
  const property = await analyticsSourceRepo.findByProjectIdWithConnection(
    project.id,
  );
  if (!property) {
    throw new ServiceError(404, "Google Analytics is not connected", {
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
export async function getGaConnectionStatus(
  userId: string,
  projectCuid: string,
) {
  const project = await requireOwnedProject(userId, projectCuid);
  const property = await analyticsSourceRepo.findByProjectIdWithConnection(
    project.id,
  );
  const configured = isGoogleOAuthConfigured();

  if (!property) {
    return { configured, status: "missing" as const, property: null };
  }

  const bounds = await analyticsDailyRepo.dateBounds(property.id);
  const today = todayInZone(new Date(), property.timeZone);
  const unmatched = bounds
    ? await analyticsDailyRepo.unmatchedSummary(
        property.id,
        bounds.first,
        today,
      )
    : { count: 0, sessions: 0, totalSessions: 0 };

  return {
    configured,
    status: gateOfProperty(property),
    property: {
      cuid: property.cuid,
      propertyId: property.siteId,
      propertyName: property.siteName,
      accountName: property.accountName,
      currency: property.currency,
      timeZone: property.timeZone,
      googleAccountEmail: property.gaConnection?.googleAccountEmail ?? null,
      backfillMonths: property.backfillMonths,
      backfillStatus: property.backfillStatus,
      lastSyncAt: property.lastSyncAt?.toISOString() ?? null,
      lastSyncStatus: property.lastSyncStatus,
      lastSyncNotes: property.lastSyncNotes,
      disconnectedAt: property.disconnectedAt?.toISOString() ?? null,
      reauthRequiredAt:
        property.gaConnection?.reauthRequiredAt?.toISOString() ?? null,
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
