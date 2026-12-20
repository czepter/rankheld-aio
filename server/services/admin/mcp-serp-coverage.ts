import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as serpTaskLogRepo from "#server/repositories/serp-task-log.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { asSystem } from "#server/services/context";
import { requireProjectAccess } from "#server/services/projects/access";
import { toIsoDate } from "#server/services/serp/clock";
import { projectDomain } from "#server/services/serp/constants";
import { toItems } from "#server/services/serp/ranking-shapes";
import { ownItemForDomain } from "#server/workers/lib/serp/dataforseo";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";

export type McpSerpCoverageInput = {
  projectCuid: string;
  startDate: string;
  endDate: string;
  keyword?: string;
};

type CoverageTask = {
  providerTaskId: string;
  enqueuedAt: string;
  retrievedAt: string | null;
  abandonedAt: string | null;
};

type MeasuredDay = {
  date: string;
  rank: number | null;
  url: string | null;
  deepestRank: number | null;
  resultCount: number;
  providerTaskId: string | null;
  fetchedAt: string;
  tasks: CoverageTask[];
};

export type CoverageDay =
  | (MeasuredDay & { status: "ranked" })
  | (MeasuredDay & { status: "not_found"; nearMatches: string[] })
  | { date: string; status: "missing"; tasks: CoverageTask[] };

export type McpSerpCoverageResult = {
  domain: string;
  daily: { date: string; tracked: number; measured: number; ranked: number }[];
  keywords: {
    keyword: string;
    serpKeywordId: number;
    device: string | null;
    fetchFrequency: string | null;
    unitActive: boolean | null;
    lastEnqueuedAt: string | null;
    lastMeasuredAt: string | null;
    summary: { ranked: number; notFound: number; missing: number };
    /** Retrieved tasks no stored row carries — overwritten by a same-day crawl or re-dated. */
    retrievedTasksWithoutRow: string[];
    days: CoverageDay[];
  }[];
};

function datesBetween(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const cursor = new Date(`${startDate}T00:00:00Z`);
  while (toIsoDate(cursor) <= endDate) {
    dates.push(toIsoDate(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

const iso = (value: Date | null) => value?.toISOString() ?? null;

/**
 * Why does a tracked keyword drop out of the project's "ranking keywords"
 * count on some days? Lines up, per keyword and UTC day, the stored
 * `serp_rankings` row (own rank, deepest organic rank, result count), the
 * `serp_task_log` rows enqueued that day, and lookalike domains when the own
 * domain was not matched. A day is `missing` (no row — never enqueued, task
 * open/abandoned, or its result landed on another date), `not_found` (row
 * stored, own domain absent from it) or `ranked`. Same domain matching and
 * active-keyword set as `getProjectSerpTrend`. `daily` counts real rows only;
 * the chart also carries weekly and monthly results forward.
 */
export async function diagnoseSerpCoverageForMcp(
  input: McpSerpCoverageInput,
): Promise<McpSerpCoverageResult> {
  const project = await requireProjectAccess(
    asSystem("mcp-admin-serp-coverage"),
    input.projectCuid,
    "project.read",
  );
  const domain = projectDomain(project.rootUrl ?? "");
  const dates = datesBetween(input.startDate, input.endDate);

  const wanted = input.keyword ? normalizeSerpKeyword(input.keyword) : null;
  const tracked = new Map<number, string>();
  for (const row of await trackedKeywordRepo.listByProject(project.id)) {
    if (!row.active) continue;
    if (wanted && row.normalizedKeyword !== wanted) continue;
    if (!tracked.has(row.serpKeywordId))
      tracked.set(row.serpKeywordId, row.keyword);
  }
  const ids = [...tracked.keys()];

  const emptyDaily = dates.map((date) => ({
    date,
    tracked: ids.length,
    measured: 0,
    ranked: 0,
  }));
  if (ids.length === 0) return { domain, daily: emptyDaily, keywords: [] };

  const dayAfterEnd = new Date(`${input.endDate}T00:00:00Z`);
  dayAfterEnd.setUTCDate(dayAfterEnd.getUTCDate() + 1);
  const [units, rows, tasks] = await Promise.all([
    serpKeywordRepo.findByIds(ids),
    serpRankingRepo.listBySerpKeywordIds(ids, input.startDate),
    serpTaskLogRepo.listBySerpKeywordIdsEnqueuedInRange(
      ids,
      new Date(`${input.startDate}T00:00:00Z`),
      dayAfterEnd,
    ),
  ]);
  const unitById = new Map(units.map((unit) => [unit.id, unit]));
  const rowByKey = new Map(
    rows
      .filter((row) => row.date <= input.endDate)
      .map((row) => [`${row.serpKeywordId}|${row.date}`, row]),
  );
  const storedTaskIds = new Set(rows.map((row) => row.providerTaskId));
  // "50mm-freunde" out of "50mm-freunde.de": catches the own brand on another
  // TLD or host the exact matcher rejects.
  const brand = domain.split(".")[0] ?? domain;

  const dailyByDate = new Map(emptyDaily.map((d) => [d.date, d]));

  const keywords = ids.map((serpKeywordId) => {
    const unit = unitById.get(serpKeywordId);
    const unitTasks = tasks.filter((t) => t.serpKeywordId === serpKeywordId);
    const summary = { ranked: 0, notFound: 0, missing: 0 };

    const days = dates.map((date): CoverageDay => {
      const dayTasks = unitTasks
        .filter((t) => toIsoDate(t.enqueuedAt) === date)
        .map((t) => ({
          providerTaskId: t.providerTaskId,
          enqueuedAt: t.enqueuedAt.toISOString(),
          retrievedAt: iso(t.retrievedAt),
          abandonedAt: iso(t.abandonedAt),
        }));
      const row = rowByKey.get(`${serpKeywordId}|${date}`);
      if (!row) {
        summary.missing++;
        return { date, status: "missing", tasks: dayTasks };
      }

      const items = toItems(row.items);
      const own = ownItemForDomain(items, domain);
      const measured: MeasuredDay = {
        date,
        rank: own?.rank ?? null,
        url: own?.url ?? null,
        deepestRank: items.reduce<number | null>(
          (max, item) => (max === null || item.rank > max ? item.rank : max),
          null,
        ),
        resultCount: row.resultCount,
        providerTaskId: row.providerTaskId,
        fetchedAt: row.fetchedAt.toISOString(),
        tasks: dayTasks,
      };
      const daily = dailyByDate.get(date)!;
      daily.measured++;
      if (own) {
        daily.ranked++;
        summary.ranked++;
        return { ...measured, status: "ranked" };
      }
      summary.notFound++;
      return {
        ...measured,
        status: "not_found",
        nearMatches: items
          .filter((item) => item.domain.toLowerCase().includes(brand))
          .map((item) => `${item.domain}#${item.rank}`),
      };
    });

    return {
      keyword: tracked.get(serpKeywordId)!,
      serpKeywordId,
      device: unit?.device ?? null,
      fetchFrequency: unit?.fetchFrequency ?? null,
      unitActive: unit?.active ?? null,
      lastEnqueuedAt: iso(unit?.lastEnqueuedAt ?? null),
      lastMeasuredAt: iso(unit?.lastMeasuredAt ?? null),
      summary,
      retrievedTasksWithoutRow: unitTasks
        .filter((t) => t.retrievedAt && !storedTaskIds.has(t.providerTaskId))
        .map((t) => t.providerTaskId),
      days,
    };
  });

  return { domain, daily: emptyDaily, keywords };
}
