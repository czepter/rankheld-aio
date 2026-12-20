/**
 * The Website-Check overview: every page of the last recorded audit with its
 * light, what is open on it, its keyword, and how it stood in the runs before.
 */
import * as stateRepo from "#server/repositories/audit-page-state.repo";
import * as pageTargetRepo from "#server/repositories/page-target.repo";
import * as pageRepo from "#server/repositories/page.repo";
import { PAGE_STATE_CHECKS } from "#server/services/audit/checks/registry";
import type { Actor } from "#server/services/context";
import { requireProjectAccess } from "#server/services/projects/access";
import { pageStates, runView } from "#server/services/website-check/history";
import { suggestTargets } from "#server/services/website-check/targets";
import type {
  CheckState,
  WebsiteCheckList,
  WebsiteCheckListItem,
} from "~~/shared/types/check-state";

export const LIST_HISTORY_RUNS = 5;

const WORST_FIRST: Record<CheckState, number> = {
  red: 0,
  yellow: 1,
  green: 2,
  unchecked: 3,
};

const inCheckOrder = (ids: string[]) =>
  [...ids].sort(
    (a, b) => PAGE_STATE_CHECKS.indexOf(a) - PAGE_STATE_CHECKS.indexOf(b),
  );

export async function getWebsiteCheckList(
  actor: Actor,
  projectCuid: string,
): Promise<WebsiteCheckList> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const runs = await stateRepo.listRecordedRuns({
    projectId: project.id,
    limit: LIST_HISTORY_RUNS,
  });
  const [latest, ...earlier] = runs;
  const counts = { pages: 0, red: 0, yellow: 0, green: 0 };
  if (!latest) return { run: null, counts, pages: [] };

  const rows = await stateRepo.listByRuns([latest.id]);
  const urls = rows.map((row) => row.url);
  const [older, refs, targets] = await Promise.all([
    stateRepo.listByRuns(
      earlier.map((run) => run.id),
      urls,
    ),
    pageRepo.listRefsByUrls(project.id, urls),
    pageTargetRepo.listWithUrlByProjectId(project.id),
  ]);

  const refByUrl = new Map(refs.map((ref) => [ref.url, ref]));
  const targetByUrl = new Map(targets.map((target) => [target.url, target]));
  const suggestions = await suggestTargets(
    project.id,
    refs
      .filter((ref) => !targetByUrl.has(ref.url))
      .map((ref) => ({ pageId: ref.id, url: ref.url })),
  );
  const earlierRows = [...earlier].reverse().map((run) => ({
    judgedChecks: run.judgedChecks,
    rows: new Map(
      older.filter((row) => row.runId === run.id).map((r) => [r.url, r]),
    ),
  }));

  const pages: WebsiteCheckListItem[] = rows.map((row) => {
    const { light } = pageStates(row, latest.judgedChecks);
    const ref = refByUrl.get(row.url);
    const target = targetByUrl.get(row.url);
    return {
      url: row.url,
      pageId: ref?.cuid ?? null,
      light,
      target: target ? { keyword: target.keyword, place: target.place } : null,
      suggestion: (ref && suggestions.get(ref.id)) ?? null,
      open: [...inCheckOrder(row.red), ...inCheckOrder(row.yellow)],
      history: [
        ...earlierRows.flatMap((run) => {
          const old = run.rows.get(row.url);
          return old ? [pageStates(old, run.judgedChecks).light] : [];
        }),
        light,
      ],
    };
  });

  pages.sort(
    (a, b) =>
      WORST_FIRST[a.light] - WORST_FIRST[b.light] ||
      b.open.length - a.open.length ||
      a.url.length - b.url.length ||
      a.url.localeCompare(b.url),
  );

  counts.pages = pages.length;
  for (const page of pages) {
    if (page.light !== "unchecked") counts[page.light] += 1;
  }

  return { run: runView(latest), counts, pages };
}
