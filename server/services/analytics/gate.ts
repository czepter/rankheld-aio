import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import type { AnalyticsGate } from "~~/shared/utils/analytics-metrics";

import { isAnySourceConfigured, isSourceConfigured } from "./access";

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
