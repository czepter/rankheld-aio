import * as projectRepo from "#server/repositories/project.repo";
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import type {
  NewOwnPosition,
  OwnPositionValue,
  UnitDomain,
} from "#server/repositories/serp-own-position.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  comparableDomain,
  ownItemForDomain,
} from "#server/workers/lib/serp/dataforseo";
import type { SerpResultItem } from "~~/shared/types/serp-rankings";
import { projectDomain } from "./constants";
import { ownDuplicateUrls, toItems } from "./ranking-shapes";

export type { OwnPositionValue };

/**
 * The own position is stored once per (technical unit, domain, day), when the
 * SERP is stored, and read from there. The stored value is always what the
 * readers used to compute from `serp_rankings.items`; this module is the one
 * place that computes it, writes it, and falls back to computing it for a day
 * that has no stored row yet.
 */

/** The key a domain is stored and read under: punycode, lower case, no `www.`. */
export function ownPositionDomain(domain: string): string {
  return comparableDomain(domain);
}

/** The domain of a project, in the form it is stored under. */
export function ownPositionDomainOfProject(rootUrl: string): string {
  return ownPositionDomain(projectDomain(rootUrl));
}

/** What `ownItemForDomain` and `ownDuplicateUrls` give for the items of one day. */
export function computeOwnPosition(
  items: readonly SerpResultItem[],
  domain: string,
): OwnPositionValue {
  const own = ownItemForDomain(items, domain);
  return {
    rank: own?.rank ?? null,
    url: own?.url ?? null,
    title: own?.title ?? null,
    duplicateUrls: ownDuplicateUrls(items, domain),
  };
}

/** The own-position rows of one stored ranking for each of the domains. */
export function ownPositionRows(
  ranking: { serpKeywordId: number; date: string; items: unknown },
  domains: readonly string[],
): NewOwnPosition[] {
  const items = toItems(ranking.items);
  return [...new Set(domains)].map((domain) => ({
    serpKeywordId: ranking.serpKeywordId,
    domain,
    date: ranking.date,
    ...computeOwnPosition(items, domain),
  }));
}

/** Stored domains of every project that tracks each of the units. */
export async function ownDomainsByUnit(
  serpKeywordIds?: readonly number[],
): Promise<Map<number, string[]>> {
  const rows = await trackedKeywordRepo.listUnitRootUrls(serpKeywordIds);
  const byUnit = new Map<number, Set<string>>();
  for (const row of rows) {
    const domains = byUnit.get(row.serpKeywordId) ?? new Set<string>();
    domains.add(ownPositionDomainOfProject(row.rootUrl));
    byUnit.set(row.serpKeywordId, domains);
  }
  return new Map([...byUnit].map(([unit, domains]) => [unit, [...domains]]));
}

/**
 * The own-position rows to store together with a ranking: one per domain of
 * the projects tracking the unit. Empty when nobody tracks it.
 */
export async function ownPositionRowsForRanking(ranking: {
  serpKeywordId: number;
  date: string;
  items: unknown;
}): Promise<NewOwnPosition[]> {
  const domains = (await ownDomainsByUnit([ranking.serpKeywordId])).get(
    ranking.serpKeywordId,
  );
  return domains ? ownPositionRows(ranking, domains) : [];
}

type NeedsOwn = {
  serpKeywordId: number;
  date: string;
  own: OwnPositionValue | null;
};

/**
 * Fills the rows that have no stored own position by computing it from the
 * stored items of exactly those days. After the backfill (and for every day
 * stored since the table exists) nothing is missing and no items are read.
 */
export async function completeOwnPositions<Row extends NeedsOwn>(
  rows: readonly Row[],
  domain: string,
  /** The project reading, to cut to its depth; `undefined` for admin reads. */
  visibleToProject: number | undefined,
): Promise<(Row & { own: OwnPositionValue })[]> {
  const missing = rows.filter((row) => row.own === null);
  if (missing.length === 0) return rows as (Row & { own: OwnPositionValue })[];

  const stored = await serpRankingRepo.listItemsByUnitDates(
    missing.map((row) => ({
      serpKeywordId: row.serpKeywordId,
      date: row.date,
    })),
    visibleToProject,
  );
  const itemsByDay = new Map(
    stored.map((row) => [`${row.serpKeywordId}|${row.date}`, row.items]),
  );
  const key = ownPositionDomain(domain);
  return rows.map((row) =>
    row.own
      ? (row as Row & { own: OwnPositionValue })
      : {
          ...row,
          own: computeOwnPosition(
            toItems(itemsByDay.get(`${row.serpKeywordId}|${row.date}`)),
            key,
          ),
        },
  );
}

const FILL_BATCH_ROWS = 200;

/**
 * Computes and stores the own positions the given (unit, domain) pairs lack,
 * oldest rows of each unit first, `FILL_BATCH_ROWS` stored rankings at a time.
 * `sinceDate` bounds how far back it looks; `maxRows` bounds the run. Returns
 * how many positions it stored. Safe to repeat and to run alongside the live
 * writes: a day is only ever stored with the value its items give.
 */
export async function fillMissingOwnPositions(
  pairs: readonly UnitDomain[],
  options: { sinceDate?: string; maxRows?: number } = {},
): Promise<number> {
  let stored = 0;
  const maxRows = options.maxRows ?? Number.POSITIVE_INFINITY;
  while (stored < maxRows) {
    const missing = await serpOwnPositionRepo.listRankingsMissingOwnPosition(
      pairs,
      Math.min(FILL_BATCH_ROWS, maxRows - stored),
      options.sinceDate,
    );
    if (missing.length === 0) break;
    await serpOwnPositionRepo.upsertMany(
      missing.flatMap((row) => ownPositionRows(row, [row.domain])),
    );
    stored += missing.length;
  }
  return stored;
}

/** The (unit, domain) pairs of a set of root URLs per unit. */
function pairsOf(domainsByUnit: ReadonlyMap<number, readonly string[]>) {
  return [...domainsByUnit].flatMap(([serpKeywordId, domains]) =>
    domains.map((domain) => ({ serpKeywordId, domain })),
  );
}

/**
 * The history of a project's domain for the units it tracks: run when the
 * project starts tracking a unit, resumes one, or changes its domain.
 */
export async function fillOwnPositionsForProject(
  projectId: number,
): Promise<number> {
  const rootUrl = await projectRepo.findRootUrlById(projectId);
  if (rootUrl === null) return 0;
  const tracked = await trackedKeywordRepo.listByProject(projectId);
  const domain = ownPositionDomainOfProject(rootUrl);
  const units = [...new Set(tracked.map((row) => row.serpKeywordId))];
  return fillMissingOwnPositions(
    units.map((serpKeywordId) => ({ serpKeywordId, domain })),
  );
}

/**
 * The nightly safety net: whatever a tracking or a domain change left
 * without positions inside the window the readers use most.
 */
export async function fillRecentMissingOwnPositions(
  sinceDate: string,
  maxRows = 50_000,
): Promise<number> {
  return fillMissingOwnPositions(pairsOf(await ownDomainsByUnit()), {
    sinceDate,
    maxRows,
  });
}

export type OwnPositionBackfillBatch = {
  dryRun: boolean;
  /** Units handled by this call. */
  units: number;
  /** Stored rankings that got a position; in a dry run, that would. */
  positions: number;
  /** Pass back as `cursor` for the next batch; null when nothing is left. */
  nextCursor: number | null;
};

/**
 * One bounded pass of the backfill: the next `units` tracked units after
 * `cursor` (a unit id), every missing day of each, for every domain tracking
 * it. Idempotent and resumable; a finished unit costs one cheap query.
 */
export async function backfillOwnPositionsBatch(options: {
  dryRun: boolean;
  units: number;
  cursor?: number;
}): Promise<OwnPositionBackfillBatch> {
  const all = await ownDomainsByUnit();
  const remaining = [...all.keys()]
    .sort((a, b) => a - b)
    .filter((id) => id > (options.cursor ?? 0));
  const chunk = remaining.slice(0, options.units);
  const pairs = pairsOf(new Map(chunk.map((id) => [id, all.get(id)!])));

  const positions = options.dryRun
    ? await serpOwnPositionRepo.countRankingsMissingOwnPosition(pairs)
    : await fillMissingOwnPositions(pairs);

  return {
    dryRun: options.dryRun,
    units: chunk.length,
    positions,
    nextCursor: remaining.length > chunk.length ? chunk.at(-1)! : null,
  };
}
