import * as projectRepo from "#server/repositories/project.repo";
import { brandKeys } from "~~/shared/utils/own-profile-suggestions";

/**
 * The brand terms of a project: what its brand is called and the spellings it
 * is searched under.
 *
 * RANKH-44 (project context) defines this helper as the project's brand name
 * plus its `brand_variants`, read from `project_contexts`. That table does not
 * exist in this branch, so the terms come from what exists today: the same
 * brand keys the own-profile suggestions use, derived from the project name
 * and the registrable label of its domain (`brandKeys`). Both come in compact
 * form (letters and digits only), which the brand matcher accepts: it also
 * compares with all spaces removed on both sides.
 *
 * When RANKH-44 lands, this function body is replaced by the context read and
 * keeps its signature; every caller (the brand rule service of RANKH-62) stays
 * as it is.
 *
 * No access check: the caller already holds a project id it resolved through
 * `requireOwnedProject` or `asSystem`.
 */
export async function getBrandTerms(projectId: number): Promise<string[]> {
  const source = await projectRepo.findBrandSourceById(projectId);
  if (!source) return [];
  return brandKeys(source.name, source.rootUrl);
}
