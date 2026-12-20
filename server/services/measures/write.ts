import * as annotationRepo from "#server/repositories/annotation.repo";
import {
  dateFromIso,
  isoDay,
  shiftIsoDate,
} from "#server/services/annotations/window";
import { ServiceError } from "#server/services/errors";
import { buildMeasureDtos } from "#server/services/measures/build";
import {
  dayOf,
  joinMeasureNote,
  normalizeMeasureLinks,
  readMeasureStatus,
  splitMeasureNote,
} from "#server/services/measures/presentation";
import { getPageComparison } from "#server/services/page-comparison/get";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  MEASURE_MIN_DONE_ON,
  type EditableMeasureStatus,
  type MeasureCreateResponse,
  type MeasureEvidence,
  type MeasurePriority,
  type MeasureResponse,
} from "~~/shared/types/measures";
import type { PageComparisonDto } from "~~/shared/types/page-comparison";

export type CreateMeasureInput = {
  title: string;
  description: string;
  status: Exclude<EditableMeasureStatus, "dismissed">;
  priority: MeasurePriority | null;
  doneOn?: string;
  keywords?: string[];
  pages?: string[];
  comparison?: { id: string; gapKey: string };
};

export type PatchMeasureInput = {
  title?: string;
  description?: string;
  status?: EditableMeasureStatus;
  priority?: MeasurePriority | null;
  doneOn?: string;
  keywords?: string[];
  pages?: string[];
};

/**
 * `doneOn` is a real calendar day and not in the future. One day of slack:
 * the browser sends its own today, which can be ahead of UTC.
 */
function assertDoneOn(doneOn: string, now: Date) {
  const valid =
    /^\d{4}-\d{2}-\d{2}$/.test(doneOn) &&
    !Number.isNaN(dateFromIso(doneOn).getTime()) &&
    isoDay(dateFromIso(doneOn)) === doneOn;
  if (!valid) throw new ServiceError(400, "doneOn must be a day, YYYY-MM-DD");
  if (doneOn < MEASURE_MIN_DONE_ON) {
    throw new ServiceError(400, "doneOn is too long ago");
  }
  if (doneOn > shiftIsoDate(isoDay(now), 1)) {
    throw new ServiceError(400, "doneOn must not be in the future");
  }
}

/** The evidence a gap of a finished comparison leaves with the measure. */
function evidenceOf(
  comparison: PageComparisonDto,
  gapKey: string,
): MeasureEvidence {
  const gap = comparison.derived.gaps.find(
    (candidate) => candidate.key === gapKey,
  );
  if (!gap) throw new ServiceError(404, "Gap not found");

  return {
    source: "page_comparison",
    comparisonId: comparison.id,
    trackedKeywordId: comparison.trackedKeywordId,
    gapKey: gap.key,
    area: gap.area,
    comparedAt: comparison.finishedAt ?? comparison.createdAt,
    pages: comparison.pages.map((page) => ({
      domain: page.domain,
      rank: page.serp?.rank ?? null,
    })),
    values: gap.values,
    ownWorse: gap.ownWorseThanBoth,
  };
}

/** POST /api/projects/[cuid]/measures. */
export async function createMeasure(
  userId: string,
  projectCuid: string,
  input: CreateMeasureInput,
  now: Date = new Date(),
): Promise<MeasureCreateResponse> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );
  if (input.doneOn !== undefined) {
    if (input.status !== "done") {
      throw new ServiceError(400, "doneOn needs the status done");
    }
    assertDoneOn(input.doneOn, now);
  }

  let evidence: MeasureEvidence | null = null;
  let idempotencyKey: string | null = null;
  let keywords = input.keywords;
  let pages = input.pages;

  if (input.comparison) {
    const comparison = await getPageComparison(
      userId,
      projectCuid,
      input.comparison.id,
    );
    evidence = evidenceOf(comparison, input.comparison.gapKey);
    idempotencyKey = `page-comparison:${comparison.id}:${evidence.gapKey}`;
    keywords ??= [comparison.keyword];
    pages ??= comparison.pages[0] ? [comparison.pages[0].url] : [];

    const existing = await annotationRepo.findByIdempotencyKey(
      project.id,
      userId,
      idempotencyKey,
    );
    if (existing?.kind === "measure") {
      const [measure] = await buildMeasureDtos(project.id, [existing], now);
      return { measure: measure!, created: false };
    }
  }

  const { row, created } = await annotationRepo.createMeasureWithLinks(
    {
      projectId: project.id,
      userId,
      date:
        input.status === "done" ? (input.doneOn ?? isoDay(now)) : isoDay(now),
      note: joinMeasureNote(input.title, input.description),
      kind: "measure",
      status: input.status,
      priority: input.priority,
      evidence,
      idempotencyKey,
    },
    normalizeMeasureLinks(keywords ?? []),
    normalizeMeasureLinks(pages ?? []),
  );

  const [measure] = await buildMeasureDtos(project.id, [row], now);
  return { measure: measure!, created };
}

/** PATCH /api/projects/[cuid]/measures/[measureCuid]. */
export async function patchMeasure(
  userId: string,
  projectCuid: string,
  measureCuid: string,
  input: PatchMeasureInput,
  now: Date = new Date(),
): Promise<MeasureResponse> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );
  if (input.doneOn !== undefined) assertDoneOn(input.doneOn, now);

  const row = await annotationRepo.patchMeasureWithLinks({
    cuid: measureCuid,
    projectId: project.id,
    userId,
    keywords:
      input.keywords === undefined
        ? undefined
        : normalizeMeasureLinks(input.keywords),
    pages:
      input.pages === undefined
        ? undefined
        : normalizeMeasureLinks(input.pages),
    buildPatch: (current) => {
      const next = input.status ?? readMeasureStatus(current.status);
      if (input.doneOn !== undefined && next !== "done") {
        throw new ServiceError(400, "doneOn needs the status done");
      }

      const patch: Partial<annotationRepo.NewAnnotationRow> = {};
      if (input.title !== undefined || input.description !== undefined) {
        const stored = splitMeasureNote(current.note);
        patch.note = joinMeasureNote(
          input.title ?? stored.title,
          input.description ?? stored.description,
        );
      }
      if (input.status !== undefined) patch.status = input.status;
      if (input.priority !== undefined) patch.priority = input.priority;

      /* The date of an open measure is the day it was made, of a done one the
         day it was done. */
      const wasDone = current.status === "done";
      if (next === "done") {
        if (input.doneOn !== undefined) patch.date = input.doneOn;
        else if (!wasDone) patch.date = isoDay(now);
      } else if (wasDone) {
        patch.date = dayOf(current.createdAt);
      }
      return patch;
    },
  });
  if (!row) throw new ServiceError(404, "Measure not found");

  const [measure] = await buildMeasureDtos(project.id, [row], now);
  return { measure: measure! };
}
