import * as serpKeywordFrequencyChangeRepo from "#server/repositories/serp-keyword-frequency-change.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { asSystem } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { toIsoDate } from "#server/services/serp/clock";
import { projectDomain } from "#server/services/serp/constants";
import { isMissedOn } from "#server/services/serp/measurement";
import { addDaysIso } from "#server/utils/date-window";
import {
  completeOwnPositions,
  ownPositionDomain,
} from "#server/services/serp/own-positions";
import {
  diagnoseTimeline,
  type SerpTimelineEntry,
} from "~~/shared/utils/serp-diagnosis";
import { serpFetchFrequencyOn } from "~~/shared/utils/serp-fetch-frequency";
import type { SerpMeasurementStatus } from "~~/shared/utils/serp-measurement";

import type { SerpMeasurementRow } from "#server/repositories/serp-measurement.repo";

/**
 * Backs the SERP measurement-diagnostics admin tools. Every tool is scoped to
 * a project (units are shared across projects, but "my position" only exists
 * relative to a project domain), and only reads units the project tracks.
 */

type Scope = {
  projectId: number;
  domain: string;
  /** serp_keyword_id -> keyword text, for the project's tracked units. */
  keywords: Map<number, string>;
  /** serp_keyword_id -> when the project's tracking last became active. */
  activatedAt: Map<number, Date>;
};

async function resolveScope(
  projectCuid: string,
  caller: string,
  options: { onlyActive?: boolean } = {},
): Promise<Scope> {
  const project = await requireProjectAccess(
    asSystem(caller),
    projectCuid,
    "project.read",
  );
  const keywords = new Map<number, string>();
  const activatedAt = new Map<number, Date>();
  for (const row of await trackedKeywordRepo.listByProject(project.id)) {
    if (options.onlyActive && !row.active) continue;
    if (!keywords.has(row.serpKeywordId)) {
      keywords.set(row.serpKeywordId, row.keyword);
      if (row.activatedAt) activatedAt.set(row.serpKeywordId, row.activatedAt);
    }
  }
  return {
    projectId: project.id,
    domain: projectDomain(project.rootUrl ?? ""),
    keywords,
    activatedAt,
  };
}

function datesBetween(from: string, to: string): string[] {
  const dates: string[] = [];
  const cursor = new Date(`${from}T00:00:00Z`);
  while (toIsoDate(cursor) <= to) {
    dates.push(toIsoDate(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

const iso = (value: Date | null) => value?.toISOString() ?? null;

export type McpMeasurementFilter = {
  projectCuid: string;
  serpKeywordId?: number;
  from: string;
  to: string;
};

export type InspectedMeasurement = {
  serp_keyword_id: number;
  keyword: string;
  date: string;
  status: SerpMeasurementStatus;
  depth_requested: number | null;
  depth_fetched: number | null;
  pages_requested: number | null;
  pages_ok: number | null;
  failed_pages: number[];
  /** Own best position for the project domain; null = not found OR unknown (see status). */
  position: number | null;
  found_url: string | null;
  provider: string | null;
  provider_task_id: string | null;
  error_code: string | null;
  error_message: string | null;
  retry_count: number | null;
  started_at: string | null;
  finished_at: string | null;
  serp_features: unknown;
  /** The poisoned-SERP check replaced this day's results with the Web-mode ones. */
  restored_from_web: boolean;
};

type RankingLookup = Map<
  string,
  { position: number | null; url: string | null }
>;

async function loadPositions(
  scope: Scope,
  ids: number[],
  from: string,
  to: string,
): Promise<RankingLookup> {
  const rows = await completeOwnPositions(
    await serpOwnPositionRepo.listRange(
      ids,
      ownPositionDomain(scope.domain),
      from,
      to,
    ),
    scope.domain,
    // Operator diagnostics see the stored results, not a project's cut.
    undefined,
  );
  const lookup: RankingLookup = new Map();
  for (const row of rows) {
    lookup.set(`${row.serpKeywordId}|${row.date}`, {
      position: row.own.rank,
      url: row.own.url,
    });
  }
  return lookup;
}

function toInspected(
  scope: Scope,
  row: SerpMeasurementRow,
  positions: RankingLookup,
): InspectedMeasurement {
  const hit = positions.get(`${row.serpKeywordId}|${row.date}`);
  return {
    serp_keyword_id: row.serpKeywordId,
    keyword: scope.keywords.get(row.serpKeywordId) ?? "",
    date: row.date,
    status: row.status as SerpMeasurementStatus,
    depth_requested: row.depthRequested,
    depth_fetched: row.depthFetched,
    pages_requested: row.pagesRequested,
    pages_ok: row.pagesOk,
    failed_pages: row.failedPages ?? [],
    position: hit?.position ?? null,
    found_url: hit?.url ?? null,
    provider: row.provider,
    provider_task_id: row.providerTaskId,
    error_code: row.errorCode,
    error_message: row.errorMessage,
    retry_count: row.retryCount,
    started_at: iso(row.startedAt),
    finished_at: iso(row.finishedAt),
    serp_features: row.serpFeatures,
    restored_from_web: row.restoredFromWeb,
  };
}

/** A ranking row with no measurement row: measured before diagnostics existed. */
function legacyEntry(
  scope: Scope,
  serpKeywordId: number,
  date: string,
  positions: RankingLookup,
): InspectedMeasurement {
  const hit = positions.get(`${serpKeywordId}|${date}`);
  return {
    serp_keyword_id: serpKeywordId,
    keyword: scope.keywords.get(serpKeywordId) ?? "",
    date,
    status: "unknown_legacy",
    depth_requested: null,
    depth_fetched: null,
    pages_requested: null,
    pages_ok: null,
    failed_pages: [],
    position: hit?.position ?? null,
    found_url: hit?.url ?? null,
    provider: null,
    provider_task_id: null,
    error_code: null,
    error_message: null,
    retry_count: null,
    started_at: null,
    finished_at: null,
    serp_features: null,
    restored_from_web: false,
  };
}

/**
 * Every measurement of a unit set in `[from, to]` — stored diagnostics rows
 * plus ranking rows that predate them (as `unknown_legacy`), merged.
 */
async function loadMeasurements(
  scope: Scope,
  ids: number[],
  from: string,
  to: string,
): Promise<InspectedMeasurement[]> {
  if (ids.length === 0) return [];
  const [rows, rankingDates, positions] = await Promise.all([
    serpMeasurementRepo.listByUnitsInRange(ids, from, to),
    serpRankingRepo.listUnitDatesInRange(ids, from, to),
    loadPositions(scope, ids, from, to),
  ]);
  const measured = new Set(rows.map((r) => `${r.serpKeywordId}|${r.date}`));
  const result = rows.map((row) => toInspected(scope, row, positions));
  for (const ranking of rankingDates) {
    if (measured.has(`${ranking.serpKeywordId}|${ranking.date}`)) continue;
    result.push(
      legacyEntry(scope, ranking.serpKeywordId, ranking.date, positions),
    );
  }
  return result;
}

function unitIdsFor(scope: Scope, serpKeywordId?: number): number[] {
  if (serpKeywordId === undefined) return [...scope.keywords.keys()];
  if (!scope.keywords.has(serpKeywordId)) {
    throw new ServiceError(
      404,
      `serp_keyword_id ${serpKeywordId} is not tracked by this project`,
    );
  }
  return [serpKeywordId];
}

export type McpInspectInput = McpMeasurementFilter & {
  statuses?: SerpMeasurementStatus[];
  limit: number;
};

/** Raw measurements, newest first. */
export async function inspectSerpMeasurementsForMcp(input: McpInspectInput) {
  const scope = await resolveScope(
    input.projectCuid,
    "mcp-admin-inspect-serp-measurements",
  );
  const ids = unitIdsFor(scope, input.serpKeywordId);
  const all = await loadMeasurements(scope, ids, input.from, input.to);

  const filtered = input.statuses?.length
    ? all.filter((m) => input.statuses!.includes(m.status))
    : all;
  const sorted = filtered.sort((a, b) => {
    const left = a.started_at ?? `${a.date}T00:00:00.000Z`;
    const right = b.started_at ?? `${b.date}T00:00:00.000Z`;
    return right.localeCompare(left);
  });

  return {
    domain: scope.domain,
    total: sorted.length,
    returned: Math.min(sorted.length, input.limit),
    measurements: sorted.slice(0, input.limit),
  };
}

/** One keyword, one window: measurement problem or real SERP movement? */
export async function diagnoseSerpChangeForMcp(
  input: McpMeasurementFilter & { serpKeywordId: number },
) {
  const scope = await resolveScope(
    input.projectCuid,
    "mcp-admin-diagnose-serp-change",
  );
  const ids = unitIdsFor(scope, input.serpKeywordId);
  const measurements = await loadMeasurements(scope, ids, input.from, input.to);

  const timeline: SerpTimelineEntry[] = measurements
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((m) => ({
      date: m.date,
      status: m.status,
      position: m.position,
      depth_fetched: m.depth_fetched,
      depth_requested: m.depth_requested,
      error_code: m.error_code,
      failed_pages: m.failed_pages,
    }));

  const diagnosis = diagnoseTimeline(timeline);

  return {
    keyword: scope.keywords.get(input.serpKeywordId) ?? "",
    window: { from: input.from, to: input.to },
    measurements: diagnosis.measurements,
    verdict: diagnosis.verdict,
    reasons: diagnosis.reasons,
    // `failed_pages` stays on the raw tool; the timeline keeps what a human
    // needs to see why a day was discounted.
    timeline: timeline.map(({ failed_pages: _failedPages, ...entry }) => entry),
    valid_position_series: diagnosis.valid_position_series,
  };
}

/** Measurement quality per day for a project's active keyword units. */
export async function serpHealthForMcp(input: {
  projectCuid: string;
  from: string;
  to: string;
}) {
  const scope = await resolveScope(input.projectCuid, "mcp-admin-serp-health", {
    onlyActive: true,
  });
  const ids = [...scope.keywords.keys()];
  const dates = datesBetween(input.from, input.to);
  if (ids.length === 0) return { domain: scope.domain, units: 0, days: [] };

  const [rows, rankingDates, units, changes] = await Promise.all([
    serpMeasurementRepo.listByUnitsInRange(ids, input.from, input.to),
    serpRankingRepo.listUnitDatesInRange(ids, input.from, input.to),
    serpKeywordRepo.findByIds(ids),
    serpKeywordFrequencyChangeRepo.listSince(ids, input.from),
  ]);

  const byDate = new Map<string, SerpMeasurementRow[]>();
  for (const row of rows) {
    const list = byDate.get(row.date) ?? [];
    list.push(row);
    byDate.set(row.date, list);
  }

  // Dates on which each unit has any row (stored diagnostics or legacy ranking).
  const rowDatesByUnit = new Map<number, string[]>();
  const addRowDate = (unit: number, date: string) => {
    const list = rowDatesByUnit.get(unit) ?? [];
    if (!list.includes(date)) list.push(date);
    rowDatesByUnit.set(unit, list);
  };
  for (const row of rows) {
    // A placeholder "run never happened" row is no evidence the unit was due.
    if (row.status === "failed" && row.providerTaskId === null) continue;
    addRowDate(row.serpKeywordId, row.date);
  }
  for (const ranking of rankingDates) {
    addRowDate(ranking.serpKeywordId, ranking.date);
  }
  const haveRow = new Set<string>([
    ...rows.map((r) => `${r.serpKeywordId}|${r.date}`),
    ...rankingDates.map((r) => `${r.serpKeywordId}|${r.date}`),
  ]);
  const frequencyById = new Map(
    units.map((u) => [u.id, u.fetchFrequency] as const),
  );

  const days = dates.map((date) => {
    const dayRows = byDate.get(date) ?? [];
    const counts = { ok: 0, partial: 0, failed: 0, empty: 0 };
    const errorCounts = new Map<string, number>();
    let depthSum = 0;
    let depthCount = 0;
    for (const row of dayRows) {
      if (row.status in counts) {
        counts[row.status as keyof typeof counts] += 1;
      }
      if (row.errorCode) {
        errorCounts.set(
          row.errorCode,
          (errorCounts.get(row.errorCode) ?? 0) + 1,
        );
      }
      if (row.depthFetched !== null) {
        depthSum += row.depthFetched;
        depthCount += 1;
      }
    }
    const legacy = rankingDates.filter(
      (r) =>
        r.date === date &&
        !dayRows.some((d) => d.serpKeywordId === r.serpKeywordId),
    ).length;
    const total = dayRows.length;
    const share = (n: number) =>
      total === 0 ? null : Math.round((n / total) * 1000) / 1000;
    const topError = [...errorCounts.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    )[0];

    // A unit counts as "without measurement" only when it was due that day —
    // medium/low units are measured weekly/monthly, not daily. The earlier row
    // is only known inside the queried window, so for those a missing earlier
    // row means "cannot tell" and is not counted. Days before the project's
    // tracking became active (midnight UTC of the day) do not count either: a
    // paused unit is not measured, and the reactivation day itself missed the
    // 04:00 run.
    const dayStart = Date.parse(`${date}T00:00:00Z`);
    let unitsWithoutMeasurement = 0;
    for (const id of ids) {
      if (haveRow.has(`${id}|${date}`)) continue;
      const activatedAt = scope.activatedAt.get(id);
      if (activatedAt && activatedAt.getTime() >= dayStart) continue;
      const frequency = serpFetchFrequencyOn(
        date,
        frequencyById.get(id) ?? "medium",
        changes.filter((c) => c.serpKeywordId === id),
      );
      if (frequency === "high") {
        unitsWithoutMeasurement += 1;
        continue;
      }
      const unitDates = rowDatesByUnit.get(id) ?? [];
      const earlier = unitDates
        .filter((d) => d < date)
        .sort()
        .at(-1);
      // A run a day late is no miss; past the window the next day is unknown.
      const nextDay = addDaysIso(date, 1);
      const measuredNextDay =
        nextDay > input.to ? null : unitDates.includes(nextDay);
      if (
        earlier &&
        isMissedOn(
          { fetchFrequency: frequency, lastRowDate: earlier, measuredNextDay },
          date,
        )
      ) {
        unitsWithoutMeasurement += 1;
      }
    }

    return {
      date,
      measurements: total,
      ...counts,
      unknown_legacy: legacy,
      share: {
        ok: share(counts.ok),
        partial: share(counts.partial),
        failed: share(counts.failed),
        empty: share(counts.empty),
      },
      top_error_code: topError ? topError[0] : null,
      avg_depth_fetched:
        depthCount === 0 ? null : Math.round((depthSum / depthCount) * 10) / 10,
      units_without_measurement: unitsWithoutMeasurement,
    };
  });

  return { domain: scope.domain, units: ids.length, days };
}
