import * as annotationRepo from "#server/repositories/annotation.repo";
import {
  buildAnnotationResponse,
  normalizeAnnotationLinks,
} from "#server/services/annotations/presentation";
import type {
  AnnotationResponse,
  CreateAnnotationInput,
  UpdateAnnotationInput,
} from "#server/services/annotations/types";
import { ServiceError } from "#server/services/errors";
import { normalizeMeasureLinks } from "#server/services/measures/presentation";
import { requireProjectAccess } from "#server/services/projects/access";

/**
 * Write paths relocated from server/utils/project-performance-annotations.ts
 * (sub-project 3, Task 3). Logic is unchanged: the transaction still wraps
 * the annotation row plus both link tables (now inside
 * server/repositories/annotation.repo.ts's `createWithLinks` /
 * `updateWithLinks`, since services cannot open `db.transaction` directly),
 * and link writes still use the conflict-ignoring insert — matching what the
 * REST path has always done. The MCP write path (Task 5) is untouched and
 * stays non-transactional with throwing inserts, per the plan.
 *
 * The only behavioral difference from the original module: a missing project
 * or a missing annotation now throws `ServiceError` instead of calling
 * Nitro's `createError` directly, because services are transport-agnostic
 * (MCP is not HTTP) — see server/services/errors.ts. The adapter that calls
 * this service (Task 4) is responsible for translating `ServiceError` back
 * into `createError`.
 */

/** POST /api/projects/[cuid]/annotations. */
export async function createProjectAnnotation(
  userId: string,
  projectCuid: string,
  input: CreateAnnotationInput,
): Promise<AnnotationResponse> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );
  const keywords = normalizeAnnotationLinks(input.keywords);
  const pages = normalizeAnnotationLinks(input.pages);

  const annotation = await annotationRepo.createWithLinks(
    {
      projectId: project.id,
      userId,
      date: input.date,
      note: input.note,
      updatedAt: new Date(),
    },
    keywords,
    pages,
  );

  return buildAnnotationResponse(annotation, keywords, pages);
}

/** PUT /api/projects/[cuid]/annotations/[annotationCuid]. */
export async function updateProjectAnnotation(
  userId: string,
  projectCuid: string,
  annotationCuid: string,
  input: UpdateAnnotationInput,
): Promise<AnnotationResponse> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );
  const current = await annotationRepo.findByCuidProjectUser(
    project.id,
    userId,
    annotationCuid,
  );
  if (!current) throw new ServiceError(404, "Annotation not found");

  /* A measure keeps its links whole: a page url can hold a comma, which the
     note normaliser would cut in two. */
  const normalize =
    current.kind === "measure"
      ? normalizeMeasureLinks
      : normalizeAnnotationLinks;
  const keywords = normalize(input.keywords);
  const pages = normalize(input.pages);

  const annotation = await annotationRepo.updateWithLinks(
    {
      cuid: annotationCuid,
      projectId: project.id,
      userId,
      date: input.date,
      note: input.note,
      updatedAt: new Date(),
    },
    keywords,
    pages,
  );

  if (!annotation) throw new ServiceError(404, "Annotation not found");

  return buildAnnotationResponse(annotation, keywords, pages);
}
