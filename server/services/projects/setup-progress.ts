import * as projectSetupRepo from "#server/repositories/project-setup.repo";
import * as userPropertyRepo from "#server/repositories/user-property.repo";
import {
  analyticsAccessOfSource,
  mayConnectAnalytics,
} from "#server/services/analytics/connect-access";
import { getAnalyticsGate } from "#server/services/analytics/gate";
import { requireProjectAccess } from "#server/services/projects/access";
import { withDbRetry } from "#server/utils/db-retry";
import {
  SETUP_SITEMAP_LOOKBACK_DAYS,
  buildSetupProgress,
  deriveSetupSteps,
  normalizeDismissal,
  openRequiredSteps,
  setupDismissalPropertyKey,
} from "~~/shared/utils/project-setup-checklist";
import type {
  SetupDismissal,
  SetupProgress,
  SetupStep,
} from "~~/shared/utils/project-setup-checklist";
import { ServiceError } from "#server/services/errors";

const DAY_MS = 86_400_000;

async function loadSetupState(
  userId: string,
  projectCuid: string,
  now: Date,
): Promise<{
  steps: SetupStep[];
  dismissal: SetupDismissal | null;
  gates: NonNullable<SetupProgress["gates"]>;
}> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const sitemapSince = new Date(
    now.getTime() - SETUP_SITEMAP_LOOKBACK_DAYS * DAY_MS,
  );

  const [facts, dismissalRow] = await withDbRetry(() =>
    Promise.all([
      projectSetupRepo.findSetupFactsByProjectId(project.id, sitemapSince),
      userPropertyRepo.findByUserAndKey(
        userId,
        setupDismissalPropertyKey(project.cuid),
      ),
    ]),
  );

  // The project row was resolved a moment ago; it vanishing in between is a
  // deletion race, which reads as "not found" like any other missing project.
  if (!facts) throw new ServiceError(404, "Project not found");

  const analytics = await getAnalyticsGate(project.id);
  const access = await analyticsAccessOfSource(
    await mayConnectAnalytics(userId),
    analytics.source,
  );

  return {
    steps: deriveSetupSteps(facts),
    dismissal: normalizeDismissal(dismissalRow?.value),
    gates: access.visible ? { analytics: analytics.status } : {},
  };
}

/**
 * The state of a project's setup checklist, derived on every call from data
 * that already exists — nothing about the steps is stored, so it cannot go
 * stale. Only the user's "hide" click is stored (per project).
 */
export async function getProjectSetupProgress(
  userId: string,
  projectCuid: string,
  now: Date = new Date(),
): Promise<SetupProgress> {
  const { steps, dismissal, gates } = await loadSetupState(
    userId,
    projectCuid,
    now,
  );
  return { ...buildSetupProgress(steps, dismissal), gates };
}

/**
 * Hides the checklist for this project. The server records which required
 * steps are open right now; the client never supplies them. A required step
 * that is open later but was not open now is what brings the card back.
 *
 * Called again by the client when `dismissalStale` is true, which shortens
 * the record to the steps that are still open.
 */
export async function dismissProjectSetupChecklist(
  userId: string,
  projectCuid: string,
  now: Date = new Date(),
): Promise<SetupProgress> {
  const { steps, gates } = await loadSetupState(userId, projectCuid, now);

  const dismissal: SetupDismissal = {
    openRequired: openRequiredSteps(steps),
    dismissedAt: now.toISOString(),
  };
  await userPropertyRepo.upsert(
    userId,
    setupDismissalPropertyKey(projectCuid),
    dismissal,
    now,
  );

  return { ...buildSetupProgress(steps, dismissal), gates };
}
