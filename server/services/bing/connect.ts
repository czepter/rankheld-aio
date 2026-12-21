import { createId } from "@paralleldrive/cuid2";

import * as bingConnectionRepo from "#server/repositories/bing-connection.repo";
import * as bingSiteRepo from "#server/repositories/bing-site.repo";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { enqueueBingSync } from "#server/utils/bing-sync";

import { assertBingConfigured } from "./config";
import { assertProjectHasNoBingSite, fetchBingSites } from "./connections";

export type ConnectBingSiteInput = {
  bingConnectionId: number;
  siteUrl: string;
  reconnect?: boolean;
};

/** Whether the granted scopes allow writing; null when they say nothing. */
export function canSubmitFromScopes(scopes: readonly string[]): boolean | null {
  if (scopes.includes("webmaster.manage")) return true;
  if (scopes.includes("webmaster.read")) return false;
  return null;
}

/**
 * Binds a Bing site to the project. Order: ownership (404), instance setup
 * (503), "already connected" (409, unless reconnecting), connection ownership
 * (404), a live check that the account sees the site as verified (422), then
 * the write and the first sync.
 */
export async function connectBingSite(
  userId: string,
  projectCuid: string,
  input: ConnectBingSiteInput,
): Promise<{ siteCuid: string; message: string }> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "google.connect",
  );
  assertBingConfigured();
  await assertProjectHasNoBingSite(project.id, {
    allowExisting: input.reconnect === true,
  });

  const connection = await bingConnectionRepo.findByIdForUser(
    input.bingConnectionId,
    userId,
  );
  if (!connection) throw new ServiceError(404, "Bing connection not found");

  const sites = await fetchBingSites(connection);
  const match = sites.find((site) => site.siteUrl === input.siteUrl);
  if (!match?.verified) {
    throw new ServiceError(
      422,
      "The Bing account has no verified access to this site",
      { code: "bing_site_not_accessible" },
    );
  }

  // The user is connecting right now, so an earlier refusal is stale.
  await bingConnectionRepo.clearReauthRequired(connection.id);

  const canSubmit = canSubmitFromScopes(connection.scopes);
  let existing = await bingSiteRepo.findByProjectId(project.id);
  if (existing && existing.siteUrl !== input.siteUrl) {
    // Another Bing site: its history must not mix with the old one's.
    await bingSiteRepo.deleteByProjectIdReturning(project.id);
    existing = null;
  }
  const site = existing
    ? await bingSiteRepo.update(existing.id, {
        bingConnectionId: connection.id,
        siteUrl: input.siteUrl,
        lastSyncStatus: "queued",
        lastSyncError: null,
        canSubmit,
      })
    : await bingSiteRepo.insert({
        cuid: createId(),
        projectId: project.id,
        bingConnectionId: connection.id,
        siteUrl: input.siteUrl,
        lastSyncStatus: "queued",
        canSubmit,
      });
  if (!site) throw new ServiceError(500, "Failed to save Bing site");

  await enqueueBingSync({
    projectId: project.id,
    siteId: site.id,
    trigger: "connect",
  });

  return { siteCuid: site.cuid, message: "Bing sync queued" };
}
