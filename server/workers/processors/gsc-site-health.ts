import { UnrecoverableError } from "bullmq";

import { componentLogger } from "#server/infra/logger";
import {
  runGscSiteHealth,
  type GscSiteHealthDependencies,
} from "#server/services/gsc/site-health";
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
};

/**
 * Reads Search Console's sitemaps and the index status of a property's pages.
 * A quota stop is a finished job, not a failure: the pages left are next in
 * line tomorrow. An expired authorization takes the path every other GSC job
 * takes (mark the connection, one mail) and is not retried.
 */
export async function processGscSiteHealth(
  job: GscSiteHealthJob,
  dependencies: GscSiteHealthProcessorDependencies = {},
) {
  const { projectGscPropertyId, projectId } = job.data;
  const notifyAuthExpired =
    dependencies.notifyAuthExpired ?? notifyGscAuthExpired;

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

  log.info({ projectGscPropertyId, ...result }, "site health run finished");
  return result;
}
