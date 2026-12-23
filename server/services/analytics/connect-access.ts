/**
 * Who may connect an analytics source (RANKH-111). The one place that decides:
 * everyone while `analytics.connectForEveryone` is on, else instance admins.
 * Reading, syncing and disconnecting an existing connection are not gated.
 */
import * as analyticsDailyRepo from "#server/repositories/analytics-daily.repo";
import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import type { Actor } from "#server/services/context";
import { isActiveAdminUser } from "#server/services/mcp/admin-access";
import { getInstanceSetting } from "#server/services/settings/instance-settings";

import { analyticsError } from "./errors";
import { gateOfSource } from "./gate";

export async function mayConnectAnalytics(userId: string): Promise<boolean> {
  if (await getInstanceSetting("analytics.connectForEveryone")) return true;
  return isActiveAdminUser(userId);
}

/** For reads that also run without a user: nobody connects from a job. */
export async function mayActorConnectAnalytics(actor: Actor): Promise<boolean> {
  return typeof actor === "string" && mayConnectAnalytics(actor);
}

/** The refusal; `data` goes into the error for the adapter to read. */
export function analyticsConnectDisabled(data: Record<string, unknown> = {}) {
  return analyticsError(
    403,
    "analytics_connect_disabled",
    "connectDisabled",
    {},
    data,
  );
}

export async function assertMayConnectAnalytics(
  userId: string,
  data: Record<string, unknown> = {},
): Promise<void> {
  if (!(await mayConnectAnalytics(userId))) {
    throw analyticsConnectDisabled(data);
  }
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
