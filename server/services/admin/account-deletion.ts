import * as accountDataRepo from "#server/repositories/account-data.repo";
import * as accountDeletionRepo from "#server/repositories/account-deletion.repo";
import type { AccountDeletionRow } from "#server/repositories/account-deletion.repo";
import * as mcpApiKeyRepo from "#server/repositories/mcp-api-key.repo";
import * as mcpOauthRepo from "#server/repositories/mcp-oauth.repo";
import * as sessionRepo from "#server/repositories/session.repo";
import { inTransaction } from "#server/repositories/transaction.repo";
import * as userRepo from "#server/repositories/user.repo";
import {
  getGaTransport,
  type GaTokenSource,
} from "#server/services/analytics/ga-transport";
import { ServiceError } from "#server/services/errors";
import { publishMembershipRevoked } from "#server/services/events/project-events";
import { getSerpRawStorage } from "#server/infra/serp-raw-storage";
import { componentLogger } from "#server/infra/logger";
import type {
  AccountDeletionDto,
  AccountDeletionImpact,
  AccountDeletionState,
  AccountDeletionStep,
} from "#shared/types/account-deletion";

import {
  ACCOUNT_DELETION_STALE_MS,
  enqueueAccountDeletion,
} from "./account-deletion-queue";

const log = componentLogger("accountDeletion");

function toDto(row: AccountDeletionRow): AccountDeletionDto {
  return {
    status: row.status,
    step: row.step as AccountDeletionStep | null,
    projectsTotal: row.projectsTotal,
    projectsDeleted: row.projectsDeleted,
    googleRevoked: row.googleRevoked,
    googleRevokeFailed: row.googleRevokeFailed,
    lastError: row.lastError,
    requestedAt: row.requestedAt.getTime(),
    finishedAt: row.finishedAt?.getTime() ?? null,
  };
}

export async function getAccountDeletion(
  userId: string,
): Promise<AccountDeletionDto | null> {
  const row = await accountDeletionRepo.findByUserId(userId);
  return row ? toDto(row) : null;
}

export async function getAccountDeletionImpact(
  userId: string,
): Promise<AccountDeletionImpact> {
  const counts = await accountDataRepo.countImpact(userId);
  return {
    projects: counts.projects,
    keywords: counts.keywords,
    connections: {
      searchConsole: counts.searchConsole,
      analytics: counts.analytics,
      bing: counts.bing,
      analyticsTokens: counts.analyticsTokens,
    },
    memberships: counts.memberships,
    apiKeys: counts.apiKeys,
  };
}

export async function getAccountDeletionState(
  userId: string,
): Promise<AccountDeletionState> {
  const [account, deletion] = await Promise.all([
    userRepo.findById(userId),
    getAccountDeletion(userId),
  ]);
  if (!account && !deletion) throw new ServiceError(404, "Not found");
  return {
    impact: account ? await getAccountDeletionImpact(userId) : null,
    deletion,
  };
}

/**
 * Ends every way into the account and stops new keyword spend. Run inside a
 * transaction.
 */
async function lockOut(userId: string): Promise<void> {
  const now = new Date();
  await accountDataRepo.banIfNotBanned(userId, now);
  await sessionRepo.deleteByUserId(userId);
  await mcpOauthRepo.revokeAllForUser(userId, now);
  await mcpApiKeyRepo.revokeAllForUser(userId, now);
  await accountDataRepo.deactivateTrackedKeywords(userId);
}

export async function requestAccountDeletion(input: {
  userId: string;
  requestedBy: string;
  confirmEmail: string;
}): Promise<AccountDeletionDto> {
  const { userId, requestedBy, confirmEmail } = input;
  if (userId === requestedBy) {
    throw new ServiceError(400, "Cannot delete yourself");
  }
  const account = await userRepo.findById(userId);
  if (!account) throw new ServiceError(404, "Not found");
  if (confirmEmail.trim().toLowerCase() !== account.email.toLowerCase()) {
    throw new ServiceError(422, "confirmation_mismatch", {
      code: "confirmation_mismatch",
    });
  }

  await inTransaction(async () => {
    await accountDeletionRepo.insertIfAbsent({
      userId,
      email: account.email,
      name: account.name,
      requestedBy,
      projectsTotal: (await accountDataRepo.listOwnedProjectIds(userId)).length,
    });
    await lockOut(userId);
  });

  const projectIds = await accountDataRepo.listReachableProjectIds(userId);
  await Promise.all(
    projectIds.map((projectId) => publishMembershipRevoked(projectId, userId)),
  );
  try {
    await enqueueAccountDeletion(userId);
  } catch (error) {
    // The row is stored; the sweep queues it again.
    log.error({ err: error, userId }, "could not queue an account deletion");
  }
  return (await getAccountDeletion(userId))!;
}

export async function retryAccountDeletion(
  userId: string,
): Promise<AccountDeletionDto> {
  const row = await accountDeletionRepo.findByUserId(userId);
  if (!row) throw new ServiceError(404, "Not found");
  const stale =
    Date.now() - row.updatedAt.getTime() >= ACCOUNT_DELETION_STALE_MS;
  if (row.status === "done" || (row.status === "running" && !stale)) {
    throw new ServiceError(409, "Deletion cannot be retried now");
  }
  await accountDeletionRepo.update(userId, { status: "pending" });
  await enqueueAccountDeletion(userId);
  return (await getAccountDeletion(userId))!;
}

/** Revoke at Google, best effort. A token that is already dead counts. */
async function revokeGrant(source: GaTokenSource): Promise<boolean> {
  try {
    await (await getGaTransport(source)).revoke();
    return true;
  } catch (error) {
    const response = (
      error as { response?: { status?: number; data?: { error?: unknown } } }
    ).response;
    if (response?.status === 400 && response.data?.error === "invalid_token") {
      return true;
    }
    log.warn({ err: error }, "could not revoke a Google grant");
    return false;
  }
}

/**
 * Revokes and deletes each Google connection in turn, so a retry only sees the
 * ones still left and counts none twice.
 */
async function releaseGoogleConnections(userId: string): Promise<void> {
  const connections = [
    ...(await accountDataRepo.listGscConnections(userId)).map((row) => ({
      row,
      remove: () => accountDataRepo.deleteGscConnection(row.id),
    })),
    ...(await accountDataRepo.listGaConnections(userId)).map((row) => ({
      row,
      remove: () => accountDataRepo.deleteGaConnection(row.id),
    })),
  ];
  for (const { row, remove } of connections) {
    const revoked = await revokeGrant(row);
    await inTransaction(async () => {
      await accountDataRepo.liftDecompressionLimit();
      await remove();
      await accountDeletionRepo.countRevocation(userId, revoked);
    });
  }
}

/** Raw result pages of deleted units, keyed `<unit id>/<date>/<task>.json`. */
async function removeRawPayloads(unitIds: number[]): Promise<void> {
  const storage = getSerpRawStorage();
  for (const unitId of unitIds) {
    for (const key of await storage.getKeys(String(unitId))) {
      await storage.removeItem(key);
    }
  }
}

export type AccountDeletionHooks = {
  /** Tests abort here to check that a second run finishes the job. */
  afterProjectDeleted?: (count: number) => void | Promise<void>;
};

async function deleteAccountData(
  userId: string,
  email: string,
  hooks: AccountDeletionHooks,
): Promise<void> {
  const step = (name: AccountDeletionStep) =>
    accountDeletionRepo.update(userId, { step: name });

  await inTransaction(() => lockOut(userId));

  await step("revoke_google");
  await releaseGoogleConnections(userId);

  await step("delete_projects");
  // Written before the first project goes: afterwards its keywords can no
  // longer say which units they used.
  const row = (await accountDeletionRepo.findByUserId(userId))!;
  const unitIds = [
    ...new Set([
      ...(row.orphanUnitIds ?? []),
      ...(await accountDataRepo.listOwnedSerpKeywordIds(userId)),
    ]),
  ];
  const projectIds = await accountDataRepo.listOwnedProjectIds(userId);
  await accountDeletionRepo.update(userId, {
    orphanUnitIds: unitIds,
    projectsTotal: row.projectsDeleted + projectIds.length,
  });
  for (const projectId of projectIds) {
    const count = await inTransaction(async () => {
      await accountDataRepo.liftDecompressionLimit();
      return (await accountDataRepo.deleteOwnedProject(projectId, userId))
        ? accountDeletionRepo.incrementProjectsDeleted(userId)
        : null;
    });
    if (count !== null) await hooks.afterProjectDeleted?.(count);
  }

  await step("delete_keyword_units");
  const gone = await inTransaction(async () => {
    await accountDataRepo.liftDecompressionLimit();
    return accountDataRepo.deleteUntrackedSerpKeywords(unitIds);
  });
  await removeRawPayloads(gone);

  await step("delete_account");
  // Connections added since the first pass.
  await releaseGoogleConnections(userId);
  await inTransaction(async () => {
    await accountDataRepo.liftDecompressionLimit();
    await accountDataRepo.reassignForeignAnnotations(userId);
    await accountDataRepo.deleteAddressRecords(userId, email);
    await userRepo.deleteById(userId);
    await markDone(userId);
  });
}

function markDone(userId: string) {
  return accountDeletionRepo.update(userId, {
    status: "done",
    step: null,
    email: null,
    name: null,
    orphanUnitIds: null,
    lastError: null,
    finishedAt: new Date(),
  });
}

/** Without the query text and parameters a driver error carries. */
function shortMessage(error: unknown): string {
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  const message = cause instanceof Error ? cause.message : String(cause);
  return message.slice(0, 300);
}

/** Idempotent and resumable: safe to run again after a stop at any point. */
export async function runAccountDeletion(
  userId: string,
  hooks: AccountDeletionHooks = {},
): Promise<{ status: "done" | "skipped" }> {
  const row = await accountDeletionRepo.findByUserId(userId);
  if (!row || row.status === "done") return { status: "skipped" };

  await accountDeletionRepo.markRunning(userId);
  try {
    const account = await userRepo.findById(userId);
    if (account) await deleteAccountData(userId, account.email, hooks);
    else await markDone(userId);
    return { status: "done" };
  } catch (error) {
    await accountDeletionRepo.update(userId, {
      status: "failed",
      lastError: shortMessage(error),
    });
    throw error;
  }
}
