import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import { isGoogleOAuthConfigured } from "#server/utils/google-oauth";
import type { AnalyticsGate } from "~~/shared/utils/analytics-metrics";

export type AnalyticsGateState = {
  /** The instance has Google OAuth set up at all. */
  configured: boolean;
  status: AnalyticsGate;
};

/**
 * The minimal "not configured / not connected / reconnect" state the API
 * answers with until the gates of RANKH-45 exist. `missing`: no property, a
 * disconnected one or no connection; `reauth`: Google refused the grant.
 */
export function gateOfProperty(
  property:
    | (Pick<
        analyticsSourceRepo.AnalyticsSourceRow,
        "disconnectedAt" | "gaConnectionId"
      > & {
        gaConnection?: { reauthRequiredAt: Date | null } | null;
      })
    | null,
): AnalyticsGate {
  if (!property || property.disconnectedAt || !property.gaConnectionId) {
    return "missing";
  }
  if (property.gaConnection?.reauthRequiredAt) return "reauth";
  return "ok";
}

export async function getAnalyticsGate(
  projectId: number,
): Promise<AnalyticsGateState> {
  const property =
    await analyticsSourceRepo.findByProjectIdWithConnection(projectId);
  return {
    configured: isGoogleOAuthConfigured(),
    status: gateOfProperty(property),
  };
}
