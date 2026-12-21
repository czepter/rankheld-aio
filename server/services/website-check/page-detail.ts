/**
 * One page as the last recorded audit saw it: every check's light with the
 * measured values, and the headings with what names keyword and place
 * (RANKH-85/86).
 */
import * as findingRepo from "#server/repositories/audit-finding.repo";
import * as pageRepo from "#server/repositories/audit-page.repo";
import * as stateRepo from "#server/repositories/audit-page-state.repo";
import * as pageTargetRepo from "#server/repositories/page-target.repo";
import { stateOf } from "#server/services/audit/states";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { mentions } from "~~/shared/utils/target-match";
import type { WebsiteCheckPage } from "~~/shared/types/check-state";

export async function getPageCheck(
  actor: Actor,
  projectCuid: string,
  url: string,
): Promise<WebsiteCheckPage> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const [run] = await stateRepo.listRecordedRuns({
    projectId: project.id,
    limit: 1,
  });
  const [row] = run ? await stateRepo.listByRuns([run.id], [url]) : [];
  if (!run || !row) throw new ServiceError(404, "Page not checked");

  const [page, findings, targets] = await Promise.all([
    pageRepo.findByRunAndUrl(run.id, url),
    findingRepo.listByRunUrlsAndChecks(run.id, [url], run.judgedChecks),
    pageTargetRepo.listWithUrlByProjectId(project.id),
  ]);
  const target = targets.find((entry) => entry.url === url) ?? null;
  const values = new Map(findings.map((f) => [f.checkId, f.value]));

  return {
    url,
    runId: run.cuid,
    startedAt: run.startedAt?.toISOString() ?? null,
    title: page?.title ?? null,
    metaDescription: page?.metaDescription ?? null,
    target: target && { keyword: target.keyword, place: target.place },
    // `null` once the run's pages were pruned, or for a page without headings read.
    headings:
      page?.headingOutline?.map(({ level, text }) => ({
        level,
        text,
        namesKeyword: !!target && mentions(text, target.keyword),
        namesPlace: !!target?.place && mentions(text, target.place),
      })) ?? null,
    checks: run.judgedChecks.map((checkId) => ({
      checkId,
      state: stateOf(row, run.judgedChecks, checkId),
      value: values.get(checkId) ?? null,
    })),
  };
}
