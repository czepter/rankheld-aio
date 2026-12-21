import * as annotationRepo from "#server/repositories/annotation.repo";
import * as comparisonRepo from "#server/repositories/page-comparison.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { ServiceError } from "#server/services/errors";
import { buildMeasureDtos } from "#server/services/measures/build";
import {
  readMeasureEvidence,
  readMeasureStatus,
  splitMeasureNote,
} from "#server/services/measures/presentation";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  ACTIVE_MEASURE_STATUSES,
  MEASURE_STATUSES,
  type ComparisonMeasuresResponse,
  type GapMeasure,
  type MeasureCountResponse,
  type MeasuresResponse,
} from "~~/shared/types/measures";

const MEASURE_LIST_LIMIT = 500;

const CLOSED_STATUSES = MEASURE_STATUSES.filter(
  (status) => !(ACTIVE_MEASURE_STATUSES as readonly string[]).includes(status),
);

/** GET /api/projects/[cuid]/measures. */
export async function listMeasures(
  userId: string,
  projectCuid: string,
  now: Date = new Date(),
): Promise<MeasuresResponse> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const rows = await annotationRepo.listMeasuresNewestFirst(
    project.id,
    userId,
    MEASURE_LIST_LIMIT,
  );
  return { measures: await buildMeasureDtos(project.id, rows, now) };
}

/** GET /api/projects/[cuid]/measures/count. */
export async function countActiveMeasures(
  userId: string,
  projectCuid: string,
): Promise<MeasureCountResponse> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  return {
    count: await annotationRepo.countActiveMeasures(
      project.id,
      userId,
      CLOSED_STATUSES,
    ),
  };
}

/**
 * GET /api/projects/[cuid]/page-comparisons/[comparisonId]/measures.
 * Per gap, the measure made from this comparison wins, whatever its status;
 * otherwise the newest still active one made from another comparison of the
 * same keyword.
 */
export async function listComparisonMeasures(
  userId: string,
  projectCuid: string,
  comparisonCuid: string,
): Promise<ComparisonMeasuresResponse> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const comparison = await comparisonRepo.findByProjectAndCuid(
    project.id,
    comparisonCuid,
  );
  if (!comparison) throw new ServiceError(404, "Comparison not found");
  const tracked = await trackedKeywordRepo.findByProjectAndId(
    project.id,
    comparison.trackedKeywordId,
  );
  if (!tracked) throw new ServiceError(404, "Comparison not found");

  const rows = await annotationRepo.listMeasuresByComparisonKeyword(
    project.id,
    userId,
    tracked.cuid,
  );

  const own = new Map<string, GapMeasure>();
  const other = new Map<string, GapMeasure>();
  /* Newest first, so the first one seen per gap is the newest. */
  for (const row of rows) {
    const evidence = readMeasureEvidence(row.evidence);
    if (!evidence) continue;
    const status = readMeasureStatus(row.status);
    const measure = {
      id: row.cuid,
      title: splitMeasureNote(row.note).title,
      status,
    };
    const wanted =
      evidence.comparisonId === comparisonCuid
        ? own
        : (ACTIVE_MEASURE_STATUSES as readonly string[]).includes(status)
          ? other
          : null;
    if (wanted && !wanted.has(evidence.gapKey)) {
      wanted.set(evidence.gapKey, measure);
    }
  }

  return { measures: Object.fromEntries([...other, ...own]) };
}
