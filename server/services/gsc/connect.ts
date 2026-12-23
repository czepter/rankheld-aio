import { createId } from "@paralleldrive/cuid2";

import * as gscConnectionRepo from "#server/repositories/gsc-connection.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { GSC_BACKFILL_LEVELS } from "#server/utils/gsc-sync";
import { queueGscBackfillRun } from "#server/services/gsc/backfill-sync";
import { checkSiteAccess } from "#server/services/gsc/site-access";
import { assertProjectHasNoGscAccount } from "#server/services/gsc/sync-overview";
import { GSC_BACKFILL_DEFAULT_MONTHS } from "~~/shared/utils/gsc-backfill";

export type ConnectGscPropertyInput = {
  gscConnectionId: number;
  propertyUrl: string;
  /** Missing or 0: keep the stored value, otherwise the default. */
  backfillMonths?: number;
  reconnect?: boolean;
};

/**
 * Moved from server/api/projects/[cuid]/gsc-connect.post.ts (sub-project 5,
 * workers-onto-service-layer). Same check ordering: project ownership, then
 * "no existing account" (unless reconnecting), then the connection's
 * ownership, then the insert-or-update-by-existing-row branch, then
 * queueGscBackfillRun. Between the ownership of the connection and any write,
 * Google is asked whether the account has verified access to the property: the
 * property later decides which hosts the project may request.
 */
export async function connectGscProperty(
  userId: string,
  projectCuid: string,
  input: ConnectGscPropertyInput,
) {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "google.connect",
  );
  await assertProjectHasNoGscAccount(project.id, {
    allowExisting: input.reconnect === true,
  });

  const connection = await gscConnectionRepo.findByIdForUser(
    input.gscConnectionId,
    userId,
  );
  if (!connection) {
    throw new ServiceError(404, "GSC connection not found");
  }

  const access = await checkSiteAccess(connection, input.propertyUrl);
  if ("refused" in access) {
    throw new ServiceError(
      422,
      access.refused === "reauth_required"
        ? "Google authorization expired. Reconnect Google Search Console."
        : "The Google account has no verified access to this property",
    );
  }
  const { propertyType } = access.site;

  // The user is (re)connecting right now, so whatever "needs reconnect" mark
  // this connection carried is stale by definition. The OAuth callback inserts
  // a fresh connection row on the happy path, so this mostly matters for the
  // reconnect flow, where the client may hand back an existing connection id
  // (spec 1.4).
  await gscConnectionRepo.clearReauthRequired(connection.id);

  const existing = await gscPropertyRepo.findExistingForConnect(
    project.id,
    input.propertyUrl,
    input.reconnect === true,
  );

  const gscProperty = existing
    ? await gscPropertyRepo.updateProperty(existing.id, {
        gscConnectionId: connection.id,
        propertyUrl: input.propertyUrl,
        propertyType,
        backfillMonths:
          input.backfillMonths ||
          existing.backfillMonths ||
          GSC_BACKFILL_DEFAULT_MONTHS,
        lastSyncStatus: "queued",
      })
    : await gscPropertyRepo.insertProperty({
        cuid: createId(),
        projectId: project.id,
        gscConnectionId: connection.id,
        propertyUrl: input.propertyUrl,
        propertyType,
        backfillMonths: input.backfillMonths || GSC_BACKFILL_DEFAULT_MONTHS,
        lastSyncStatus: "queued",
      });

  if (!gscProperty) {
    throw new ServiceError(500, "Failed to create GSC property");
  }

  await queueGscBackfillRun({
    projectGscPropertyId: gscProperty.id,
    projectId: project.id,
    backfillMonths: gscProperty.backfillMonths,
  });

  return {
    gscPropertyId: gscProperty.id,
    gscPropertyCuid: gscProperty.cuid,
    message: `Backfill queued for ${GSC_BACKFILL_LEVELS.length} levels`,
  };
}
