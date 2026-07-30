import { createId } from "@paralleldrive/cuid2";

import * as gscConnectionRepo from "#server/repositories/gsc-connection.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import {
  enqueueGscBackfill,
  GSC_BACKFILL_LEVELS,
} from "#server/utils/gsc-sync";
import { assertProjectHasNoGscAccount } from "#server/services/gsc/sync-overview";

export type ConnectGscPropertyInput = {
  gscConnectionId: number;
  propertyUrl: string;
  propertyType: string;
  backfillMonths: number;
  reconnect?: boolean;
};

/**
 * Moved from server/api/projects/[cuid]/gsc-connect.post.ts (sub-project 5,
 * workers-onto-service-layer). Same check ordering: project ownership, then
 * "no existing account" (unless reconnecting), then the connection's
 * ownership, then the insert-or-update-by-existing-row branch, then
 * enqueueGscBackfill — identical to the original inline sequence.
 */
export async function connectGscProperty(
  userId: string,
  projectCuid: string,
  input: ConnectGscPropertyInput,
) {
  const project = await requireOwnedProject(userId, projectCuid);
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
        propertyType: input.propertyType,
        backfillMonths: input.backfillMonths || existing.backfillMonths || 3,
        lastSyncStatus: "queued",
      })
    : await gscPropertyRepo.insertProperty({
        cuid: createId(),
        projectId: project.id,
        gscConnectionId: connection.id,
        propertyUrl: input.propertyUrl,
        propertyType: input.propertyType,
        backfillMonths: input.backfillMonths || 3,
        lastSyncStatus: "queued",
      });

  if (!gscProperty) {
    throw new ServiceError(500, "Failed to create GSC property");
  }

  await enqueueGscBackfill({
    projectGscPropertyId: gscProperty.id,
    projectId: project.id,
  });

  return {
    gscPropertyId: gscProperty.id,
    gscPropertyCuid: gscProperty.cuid,
    message: `Backfill queued for ${GSC_BACKFILL_LEVELS.length} levels`,
  };
}
