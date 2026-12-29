import { hasUsableTokenEncryptionKey } from "#server/infra/token-encryption-key";
import * as analyticsDailyRepo from "#server/repositories/analytics-daily.repo";
import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import { isActiveAdminUser } from "#server/services/auth/admin-access";
import type { Actor } from "#server/services/context";
import { getInstanceSetting } from "#server/services/settings/instance-settings";
import { isGoogleOAuthConfigured } from "#server/utils/google-oauth";
import type { AnalyticsGate } from "~~/shared/utils/analytics-metrics";
import {
  ANALYTICS_PROVIDER_IDS,
  type AnalyticsProviderId,
} from "~~/shared/utils/analytics-sources";

/** Tokens can only be stored with a usable encryption key set. */
export function isTokenStorageConfigured(): boolean {
  return hasUsableTokenEncryptionKey();
}

/** Whether this instance can connect the source at all. */
export function isSourceConfigured(provider: AnalyticsProviderId): boolean {
  // Google uses OAuth; every other analytics source uses a stored token.
  return provider === "google"
    ? isGoogleOAuthConfigured()
    : isTokenStorageConfigured();
}

export function isAnySourceConfigured(): boolean {
  return ANALYTICS_PROVIDER_IDS.some(isSourceConfigured);
}

export type AnalyticsGateState = {
  /** The instance can connect the project's source, or any source. */
  configured: boolean;
  status: AnalyticsGate;
};

type ConnectionState = { reauthRequiredAt: Date | null } | null;

/**
 * The minimal "not configured / not connected / reconnect" state the API
 * answers with until the gates of RANKH-45 exist. `missing`: no source, a
 * disconnected one or no connection; `reauth`: the source refused the grant or
 * the token.
 */
export function gateOfSource(
  source: {
    disconnectedAt: Date | null;
    gaConnectionId: number | null;
    tokenConnectionId?: number | null;
    gaConnection?: ConnectionState;
    tokenConnection?: ConnectionState;
  } | null,
): AnalyticsGate {
  if (
    !source ||
    source.disconnectedAt ||
    !(source.gaConnectionId || source.tokenConnectionId)
  ) {
    return "missing";
  }
  if (
    source.gaConnection?.reauthRequiredAt ||
    source.tokenConnection?.reauthRequiredAt
  ) {
    return "reauth";
  }
  return "ok";
}

/** Also hands out the source, for a caller that needs its access state. */
export async function getAnalyticsGate(projectId: number): Promise<
  AnalyticsGateState & {
    source: Awaited<
      ReturnType<typeof analyticsSourceRepo.findByProjectIdWithConnection>
    >;
  }
> {
  const source =
    await analyticsSourceRepo.findByProjectIdWithConnection(projectId);
  return {
    source,
    configured: source
      ? isSourceConfigured(source.provider)
      : isAnySourceConfigured(),
    status: gateOfSource(source),
  };
}

/**
 * Who may connect an analytics source (RANKH-111). The one place that decides:
 * everyone while `analytics.connectForEveryone` is on, else instance admins.
 * Reading, syncing and disconnecting an existing connection are not gated.
 */
export async function mayConnectAnalytics(userId: string): Promise<boolean> {
  if (await getInstanceSetting("analytics.connectForEveryone")) return true;
  return isActiveAdminUser(userId);
}

/** For reads that also run without a user: nobody connects from a job. */
export async function mayActorConnectAnalytics(actor: Actor): Promise<boolean> {
  return typeof actor === "string" && mayConnectAnalytics(actor);
}

/** What the interface draws for one project. */
export type AnalyticsAccess = {
  canConnect: boolean;
  /** Show the analytics areas at all: there is something to do or to read. */
  visible: boolean;
  /** A source is connected now; a kept archive is visible but not connected. */
  connected: boolean;
};

type AccessSource = NonNullable<Parameters<typeof gateOfSource>[0]> & {
  id: number;
};

export async function analyticsAccessOfSource(
  canConnect: boolean,
  source: AccessSource | null,
): Promise<AnalyticsAccess> {
  const connected = gateOfSource(source) !== "missing";
  let visible = canConnect || connected;
  // A source without a connection (disconnected, or its owner left the project)
  // stays readable and deletable while it holds days.
  if (!visible && source) {
    visible = (await analyticsDailyRepo.dateBounds(source.id)) !== null;
  }
  return { canConnect, visible, connected };
}

/** The same for many projects, with one source query and one decision. */
export async function listAnalyticsAccess(
  userId: string,
  projectIds: number[],
): Promise<Map<number, AnalyticsAccess>> {
  const [canConnect, sources] = await Promise.all([
    mayConnectAnalytics(userId),
    analyticsSourceRepo.findByProjectIds(projectIds),
  ]);
  const sourceOf = new Map(sources.map((row) => [row.projectId, row]));
  return new Map(
    await Promise.all(
      projectIds.map(
        async (id) =>
          [
            id,
            await analyticsAccessOfSource(canConnect, sourceOf.get(id) ?? null),
          ] as const,
      ),
    ),
  );
}
