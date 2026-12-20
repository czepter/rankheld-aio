import type { CostCeiling } from "#server/services/spend/owner-amounts";
import * as savedKeywordRepo from "#server/repositories/saved-keyword.repo";
import type { ProjectRow } from "#server/repositories/project.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  hasUnsafeText,
  isValidId,
  MAX_TAGS_PER_KEYWORD,
} from "~~/shared/utils/saved-keywords";
import type {
  ImportPreview,
  ImportResult,
  ImportTagPlan,
  TagInput,
} from "~~/shared/types/saved-keywords";
import {
  classifyImport,
  parseImportText,
  type ClassifiedImport,
  type ImportFormat,
} from "~~/shared/utils/saved-keyword-import";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";

import { resolveMarket } from "./keyword-research-input";
import {
  checkRefresh,
  estimateRefreshForKeys,
  launchRefresh,
} from "./keyword-metrics-refresh";
import { planTags } from "./keyword-tags";
import { getSavedKeywordLimit, persistImport } from "./saved-keywords";

const NEW_SAMPLE_ROWS = 20;

export type ImportInput = {
  text: string;
  format?: ImportFormat;
  locationCode?: number;
  languageCode?: string;
  tag?: TagInput;
};

type Analysis = {
  classified: ClassifiedImport;
  /** Saved keyword ids of the rows that exist already. */
  existingIds: number[];
  headerSkipped: boolean;
  market: { locationCode: number; languageCode: string };
  remaining: number;
  limit: number;
};

const REFUSALS = {
  import_too_large: "The import is larger than 1 MiB",
  too_many_rows: "An import holds at most 2,000 rows",
} as const;

/** Reads, classifies and measures the import. Writes nothing, calls no provider. */
async function analyse(
  project: ProjectRow,
  input: ImportInput,
): Promise<Analysis> {
  const parsed = parseImportText(input.text, input.format ?? "lines");
  if (!parsed.ok) {
    throw new ServiceError(400, REFUSALS[parsed.code], { code: parsed.code });
  }
  if (input.locationCode !== undefined && !isValidId(input.locationCode)) {
    throw new ServiceError(400, "Invalid location", {
      code: "unknown_location",
    });
  }
  const market = await resolveMarket(project, input);
  const marketOnly = {
    locationCode: market.locationCode,
    languageCode: market.languageCode,
  };

  // Rows the classification will call invalid are never looked up (the
  // database cannot even compare them).
  const candidates = parsed.cells
    .filter((cell) => !hasUnsafeText(cell.keyword))
    .map((cell) => normalizeSerpKeyword(cell.keyword))
    .filter((normalized) => normalized !== "");
  const [existing, count, limit] = await Promise.all([
    savedKeywordRepo.findExisting(
      project.id,
      candidates.map((normalizedKeyword) => ({
        normalizedKeyword,
        ...marketOnly,
      })),
    ),
    savedKeywordRepo.countByProject(project.id),
    getSavedKeywordLimit(),
  ]);
  const remaining = Math.max(0, limit - count);
  const classified = classifyImport(
    parsed.cells,
    (normalizedKeyword) =>
      existing.has(
        savedKeywordRepo.marketKeyString({ normalizedKeyword, ...marketOnly }),
      ),
    remaining,
  );
  const existingIds = classified.existing.flatMap((row) => {
    const saved = existing.get(
      savedKeywordRepo.marketKeyString({
        normalizedKeyword: row.normalizedKeyword,
        ...marketOnly,
      }),
    );
    return saved ? [saved.id] : [];
  });
  return {
    classified,
    existingIds,
    headerSkipped: parsed.headerSkipped,
    market: marketOnly,
    remaining,
    limit,
  };
}

async function tagPlanOf(
  project: ProjectRow,
  tag: TagInput | undefined,
): Promise<ImportTagPlan> {
  if (tag === undefined) return null;
  const plan = await planTags(project.id, [tag]);
  const existing = plan.existing[0];
  if (existing)
    return { id: existing.id, name: existing.name, willBeCreated: false };
  return { id: null, name: plan.toCreate[0]!, willBeCreated: true };
}

function keysOf(analysis: Analysis) {
  return analysis.classified.fresh.map((row) => ({
    normalizedKeyword: row.normalizedKeyword,
    ...analysis.market,
  }));
}

/**
 * What an import would do: the count per status, the rows that are not new with
 * their reason, the tag, the capacity and what fetching metrics for the new
 * rows would cost. No write and no provider call.
 */
export async function previewImport(
  actor: Actor,
  projectCuid: string,
  input: ImportInput,
): Promise<ImportPreview> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const analysis = await analyse(project, input);
  const [tag, estimate] = await Promise.all([
    tagPlanOf(project, input.tag),
    estimateRefreshForKeys(actor, project, keysOf(analysis)),
  ]);
  const tagLinksSkipped = await countTagLinksSkipped(analysis, tag);
  return {
    counts: analysis.classified.counts,
    rows: analysis.classified.rows,
    headerSkipped: analysis.headerSkipped,
    market: analysis.market,
    tag,
    newSample: analysis.classified.fresh
      .slice(0, NEW_SAMPLE_ROWS)
      .map(({ row, keyword }) => ({ row, keyword })),
    tagLinksSkipped,
    remaining: analysis.remaining,
    limit: analysis.limit,
    estimate: { ...estimate, keywords: estimate.keywords },
  };
}

/**
 * Existing keywords that already carry 20 tags (other than the import's tag)
 * and so cannot take it. A tag that does not exist yet is checked as a stand-in
 * id, which no keyword carries.
 */
async function countTagLinksSkipped(
  analysis: Analysis,
  tag: ImportTagPlan,
): Promise<number> {
  if (tag === null || analysis.existingIds.length === 0) return 0;
  const over = await savedKeywordRepo.keywordsOverTagCap(
    analysis.existingIds,
    [tag.id ?? -1],
    MAX_TAGS_PER_KEYWORD,
  );
  return over.length;
}

/**
 * Writes the new rows (and gives the import's tag to the existing ones), then,
 * when asked, starts the metric refresh of the new rows. Everything that can
 * refuse the refresh (an open run, the spend limits, the ceiling) is checked
 * before the first row is written, so a refused request writes nothing.
 */
export async function importKeywords(
  actor: Actor,
  projectCuid: string,
  input: ImportInput & CostCeiling & { fetchMetrics?: boolean },
): Promise<ImportResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const analysis = await analyse(project, input);
  const { classified } = analysis;

  const checked =
    input.fetchMetrics && classified.fresh.length > 0
      ? await checkRefresh(actor, project, keysOf(analysis), {
          maxCostUsd: input.maxCostUsd,
          confirmed: input.confirmed,
        })
      : null;

  const toWrite = classified.fresh.map((row) => ({
    keyword: row.keyword,
    normalizedKeyword: row.normalizedKeyword,
    ...analysis.market,
  }));
  let tagLinksSkipped = 0;
  if (
    toWrite.length > 0 ||
    (input.tag !== undefined && analysis.existingIds.length > 0)
  ) {
    ({ tagLinksSkipped } = await persistImport(
      actor,
      project,
      toWrite,
      input.tag === undefined ? [] : analysis.existingIds,
      input.tag === undefined ? [] : [input.tag],
    ));
  }

  let refresh: ImportResult["refresh"] = null;
  let refreshSkipped: ImportResult["refreshSkipped"] = null;
  if (input.fetchMetrics) {
    if (!checked || checked.plan.toFetch === 0) {
      refreshSkipped = "nothing_to_fetch";
    } else {
      try {
        const started = await launchRefresh(actor, project, "saved", checked);
        refresh = started.run ? { cuid: started.run.cuid } : null;
        if (!started.run) refreshSkipped = "nothing_to_fetch";
      } catch (error) {
        // Another refresh opened in between: the rows are saved, the refresh is not.
        if (!(error instanceof ServiceError && error.statusCode === 409))
          throw error;
        refreshSkipped = "refresh_open";
      }
    }
  }
  return {
    counts: classified.counts,
    rows: classified.rows,
    headerSkipped: analysis.headerSkipped,
    refresh,
    refreshSkipped,
    tagLinksSkipped,
  };
}
