import { UnrecoverableError } from "bullmq";

import { componentLogger } from "#server/infra/logger";
import {
  runGscSiteHealth,
  type GscSiteHealthDependencies,
} from "#server/services/gsc/site-health";
import {
  createErrorEvent,
  publishProjectEvent,
} from "#server/services/events/project-events";
import { notifyGscAuthExpired } from "../lib/gsc-auth-expired-notification";

const log = componentLogger("gscSiteHealth");

type GscSiteHealthJob = {
  id?: string;
  data: {
    projectGscPropertyId: number;
    projectId: number;
    triggeredBy?: string;
  };
};

type GscSiteHealthProcessorDependencies = GscSiteHealthDependencies & {
  notifyAuthExpired?: typeof notifyGscAuthExpired;
  publishEvent?: typeof publishProjectEvent;
};

/**
 * Reads Search Console's sitemaps and the index status of a property's pages.
 * A quota stop is a finished job, not a failure: the pages left are next in
 * line tomorrow. An expired authorization takes the path every other GSC job
 * takes (mark the connection, one mail) and is not retried. A denied
 * permission is recorded as the sync error the header's bell already lists
 * for a property, and ends the job without a retry (it would be denied again).
 */
export async function processGscSiteHealth(
  job: GscSiteHealthJob,
  dependencies: GscSiteHealthProcessorDependencies = {},
) {
  const { projectGscPropertyId, projectId } = job.data;
  const notifyAuthExpired =
    dependencies.notifyAuthExpired ?? notifyGscAuthExpired;

  const publishEvent = dependencies.publishEvent ?? publishProjectEvent;

  const result = await runGscSiteHealth(projectGscPropertyId, dependencies);

  if (result.status === "auth") {
    await notifyAuthExpired({
      projectId,
      projectGscPropertyId,
      trigger: "gsc-site-health",
    });
    throw new UnrecoverableError(
      "Google authorization expired or was revoked. Reconnect Google Search Console.",
    );
  }

  if (result.status === "permission") {
    log.warn(
      { projectGscPropertyId, message: result.message },
      "Search Console denied access to the property",
    );
    await publishEvent(
      projectId,
      createErrorEvent(
        `Search Console denied access to the property: ${result.message ?? "permission denied"}. Site health check stopped.`,
      ),
      { projectGscPropertyId },
    );
  }

  log.info({ projectGscPropertyId, ...result }, "site health run finished");
  return result;
}
