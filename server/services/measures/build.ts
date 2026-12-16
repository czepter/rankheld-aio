import * as annotationRepo from "#server/repositories/annotation.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { loadMeasureEffects } from "#server/services/measures/effect-load";
import {
  readMeasureEvidence,
  readMeasureStatus,
  toMeasureDto,
} from "#server/services/measures/presentation";
import type { MeasureDto } from "~~/shared/types/measures";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";

function groupLinks<T extends { annotationId: number }>(
  rows: readonly T[],
  text: (row: T) => string,
) {
  const byAnnotation = new Map<number, string[]>();
  for (const row of rows) {
    byAnnotation.set(row.annotationId, [
      ...(byAnnotation.get(row.annotationId) ?? []),
      text(row),
    ]);
  }
  return byAnnotation;
}

/**
 * Turns measure rows into DTOs: their links, the tracked keyword and known
 * page behind each link, and the effect of the done ones. A fixed number of
 * queries however many rows there are.
 */
export async function buildMeasureDtos(
  projectId: number,
  rows: readonly annotationRepo.AnnotationRow[],
  now: Date,
): Promise<MeasureDto[]> {
  if (rows.length === 0) return [];

  const ids = rows.map((row) => row.id);
  const [keywordLinks, pageLinks] = await Promise.all([
    annotationRepo.listKeywordLinksByAnnotationIds(ids),
    annotationRepo.listPageLinksByAnnotationIds(ids),
  ]);
  const keywordsById = groupLinks(keywordLinks, (row) => row.keyword);
  const pagesById = groupLinks(pageLinks, (row) => row.page);

  const [tracked, knownPages] = await Promise.all([
    trackedKeywordRepo.listRefsByNormalizedKeywords(projectId, [
      ...new Set(
        keywordLinks.map((row) => normalizeProjectKeywordQuery(row.keyword)),
      ),
    ]),
    pageRepo.listRefsByUrls(projectId, [
      ...new Set(pageLinks.map((row) => row.page)),
    ]),
  ]);
  const trackedByText = new Map<string, typeof tracked>();
  for (const ref of tracked) {
    trackedByText.set(ref.normalizedKeyword, [
      ...(trackedByText.get(ref.normalizedKeyword) ?? []),
      ref,
    ]);
  }
  const pageIds = new Map(knownPages.map((page) => [page.url, page.cuid]));

  /* A text can be tracked several times: the one the measure was made from,
     otherwise the first active one (the list is ordered that way). */
  const trackedIdsOf = (row: annotationRepo.AnnotationRow) => {
    const preferred = readMeasureEvidence(row.evidence)?.trackedKeywordId;
    const ids = new Map<string, string>();
    for (const text of keywordsById.get(row.id) ?? []) {
      const candidates =
        trackedByText.get(normalizeProjectKeywordQuery(text)) ?? [];
      const pick =
        candidates.find((candidate) => candidate.cuid === preferred) ??
        candidates[0];
      if (pick) ids.set(text, pick.cuid);
    }
    return ids;
  };

  const effects = await loadMeasureEffects(
    projectId,
    rows
      .filter((row) => readMeasureStatus(row.status) === "done")
      .map((row) => ({
        id: row.cuid,
        doneOn: row.date,
        keywords: keywordsById.get(row.id) ?? [],
        pages: pagesById.get(row.id) ?? [],
      })),
    now,
  );

  return rows.map((row) =>
    toMeasureDto({
      row,
      keywords: keywordsById.get(row.id) ?? [],
      pages: pagesById.get(row.id) ?? [],
      trackedIds: trackedIdsOf(row),
      pageIds,
      effect: effects.get(row.cuid) ?? null,
    }),
  );
}
