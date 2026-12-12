import * as savedKeywordRepo from "#server/repositories/saved-keyword.repo";
import type { ProjectRow } from "#server/repositories/project.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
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

export type ImportInput = {
  text: string;
  format?: ImportFormat;
  locationCode?: number;
  languageCode?: string;
  tag?: TagInput;
};

type Analysis = {
  classified: ClassifiedImport;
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
async function analyse(project: ProjectRow, input: ImportInput): Promise<Analysis> {
  const parsed = parseImportText(input.text, input.format ?? "lines");
  if (!parsed.ok) {
    throw new ServiceError(400, REFUSALS[parsed.code], { code: parsed.code });
  }
  const market = await resolveMarket(project, input);
  const marketOnly = {
    locationCode: market.locationCode,
    languageCode: market.languageCode,
  };

  const candidates = parsed.cells
    .map((cell) => normalizeSerpKeyword(cell.keyword))
    .filter((normalized) => normalized !== "");
  const [existing, count, limit] = await Promise.all([
    savedKeywordRepo.findExisting(
      project.id,
      candidates.map((normalizedKeyword) => ({ normalizedKeyword, ...marketOnly })),
    ),
    savedKeywordRepo.countByProject(project.id),
    getSavedKeywordLimit(),
  ]);
  const remaining = Math.max(0, limit - count);
  const classified = classifyImport(
    parsed.cells,
    (normalizedKeyword) =>
      existing.has(savedKeywordRepo.marketKeyString({ normalizedKeyword, ...marketOnly })),
    remaining,
  );
  return {
    classified,
    headerSkipped: parsed.headerSkipped,
    market: marketOnly,
    remaining,
    limit,
  };
}

async function tagPlanOf(project: ProjectRow, tag: TagInput | undefined): Promise<ImportTagPlan> {
  if (tag === undefined) return null;
  const plan = await planTags(project.id, [tag]);
  const existing = plan.existing[0];
  if (existing) return { id: existing.id, name: existing.name, willBeCreated: false };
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
  const project = await requireOwnedProject(actor, projectCuid);
  const analysis = await analyse(project, input);
  const [tag, estimate] = await Promise.all([
    tagPlanOf(project, input.tag),
    estimateRefreshForKeys(actor, project, keysOf(analysis)),
  ]);
  return {
    counts: analysis.classified.counts,
    rows: analysis.classified.rows,
    headerSkipped: analysis.headerSkipped,
    market: analysis.market,
    tag,
    remaining: analysis.remaining,
    limit: analysis.limit,
    estimate: { ...estimate, keywords: estimate.keywords },
  };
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
  input: ImportInput & { fetchMetrics?: boolean; maxCostUsd?: number },
): Promise<ImportResult> {
  const project = await requireOwnedProject(actor, projectCuid);
  const analysis = await analyse(project, input);
  const { classified } = analysis;

  const checked =
    input.fetchMetrics && classified.fresh.length > 0
      ? await checkRefresh(actor, project, keysOf(analysis), {
          maxCostUsd: input.maxCostUsd,
        })
      : null;

  const toWrite = [...classified.fresh, ...classified.existing].map((row) => ({
    keyword: row.keyword,
    normalizedKeyword: row.normalizedKeyword,
    ...analysis.market,
  }));
  if (toWrite.length > 0) {
    await persistImport(actor, project, toWrite, input.tag === undefined ? [] : [input.tag]);
  }

  let refresh: ImportResult["refresh"] = null;
  if (checked) {
    try {
      const started = await launchRefresh(actor, project, "saved", checked, {
        maxCostUsd: input.maxCostUsd,
      });
      refresh = started.run ? { cuid: started.run.cuid } : null;
    } catch (error) {
      // Another refresh opened in between: the rows are saved, the refresh is not.
      if (!(error instanceof ServiceError && error.statusCode === 409)) throw error;
    }
  }
  return {
    counts: classified.counts,
    rows: classified.rows,
    headerSkipped: analysis.headerSkipped,
    refresh,
  };
}
