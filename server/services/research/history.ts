import { createHash } from "node:crypto";

import * as answerRepo from "#server/repositories/research-search-answer.repo";
import * as researchSearchRepo from "#server/repositories/research-search.repo";
import { inTransaction } from "#server/repositories/transaction.repo";
import type { Actor } from "#server/services/context";
import { isSystemContext } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { amountsVisibleTo } from "#server/services/spend/amounts-visible";
import { requireProjectAccess } from "#server/services/projects/access";
import { canonicalJson } from "#server/services/provider/cache-key";
import {
  RESEARCH_HISTORY_LIMIT,
  researchHistoryLimit,
  isResearchSearchKind,
  type ResearchSearchKind,
  type ResearchSearchSummary,
} from "~~/shared/types/research-history";

import { linkSearchAnswers } from "./search-answers";

export { RESEARCH_HISTORY_LIMIT };

/**
 * The one history of paid research searches (RANKH-52): what was asked, not
 * the answer. A repeated search updates `last_run_at`, so it moves to the top
 * without a second row; after each write everything beyond the newest
 * `RESEARCH_HISTORY_LIMIT` of that project and kind is deleted, in the same
 * transaction. An entry also keeps the stored answers of its calls
 * (`search-answers.ts`), so reopening it shows the paid result after the cache
 * time too; only a new search pays again.
 */

export type RecordSearchInput = {
  projectId: number;
  actor: Actor;
  kind: ResearchSearchKind;
  /** The normalised request without paging; stored as it is. */
  params: unknown;
  /** What identifies the search; defaults to `params`. Leave out views and caches. */
  identity?: unknown;
  label: string;
  /** A repeat of a search keeps the params it was stored with (a view that has no part in them). */
  keepParams?: boolean;
  resultRows?: number;
  costUsd?: number;
  /** `answerKey` of every call this run was answered by: kept readable under the entry. */
  answerKeys?: readonly (string | null)[];
};

export function hashSearchIdentity(identity: unknown): string {
  return createHash("sha256").update(canonicalJson(identity)).digest("hex");
}

export async function recordSearch(
  input: RecordSearchInput,
): Promise<researchSearchRepo.ResearchSearchRow> {
  const saved = await inTransaction(async () => {
    const saved = await researchSearchRepo.upsert({
      projectId: input.projectId,
      userId: isSystemContext(input.actor) ? null : input.actor,
      kind: input.kind,
      params: input.params,
      keepParams: input.keepParams ?? false,
      paramsHash: hashSearchIdentity(input.identity ?? input.params),
      label: input.label,
      resultRows: input.resultRows,
      costUsd: input.costUsd ?? 0,
    });
    await researchSearchRepo.trimToNewest(
      input.projectId,
      input.kind,
      researchHistoryLimit(input.kind),
    );
    return saved;
  });
  // After the commit: a refused link must never undo the record of a paid run.
  await linkSearchAnswers(input.projectId, saved.id, input.answerKeys ?? []);
  return saved;
}

export function toSearchSummary(
  row: researchSearchRepo.ResearchSearchRow,
  showAmounts: boolean,
  viewable: boolean,
): ResearchSearchSummary {
  return {
    cuid: row.cuid,
    kind: row.kind,
    label: row.label,
    params: row.params,
    resultRows: row.resultRows,
    costUsd: showAmounts ? row.costUsd : null,
    createdAt: row.createdAt.toISOString(),
    lastRunAt: row.lastRunAt.toISOString(),
    viewable,
  };
}

/** The newest searches of one kind, newest first. */
export async function listSearches(
  actor: Actor,
  projectCuid: string,
  kind: string,
): Promise<ResearchSearchSummary[]> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  if (!isResearchSearchKind(kind)) {
    throw new ServiceError(400, "Unknown kind of search", {
      code: "invalid_kind",
    });
  }
  const rows = await researchSearchRepo.listNewest(
    project.id,
    kind,
    researchHistoryLimit(kind),
  );
  const showAmounts = await amountsVisibleTo(actor);
  const viewable = await answerRepo.searchIdsWithAnswers(
    rows.map((row) => row.id),
  );
  return rows.map((row) =>
    toSearchSummary(row, showAmounts, viewable.has(row.id)),
  );
}

/** Removes one entry. Another project's entry is a 404, like a missing one. */
export async function removeSearch(
  actor: Actor,
  projectCuid: string,
  searchCuid: string,
): Promise<void> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const removed = await researchSearchRepo.removeByCuid(project.id, searchCuid);
  if (!removed) throw new ServiceError(404, "Search not found");
}
