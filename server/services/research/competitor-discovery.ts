import * as researchSearchRepo from "#server/repositories/research-search.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import type { ProjectRow } from "#server/repositories/project.repo";
import { componentLogger } from "#server/infra/logger";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { fetchSerpCompetitors } from "#server/services/provider/calls/competitor-research";
import type {
  SerpCompetitorItem,
  SerpCompetitorsAnswer,
} from "#server/services/provider/calls/competitor-research-parse";
import type { SerpCompetitorsParams } from "#server/services/provider/calls/competitor-research-request";
import { ProviderError } from "#server/services/provider/errors";
import type {
  ProviderCallContext,
  ProviderCallEstimate,
} from "#server/services/provider/types";
import { normalizeDomain } from "#server/services/serp/competitors";
import { projectDomain } from "#server/services/serp/constants";
import {
  DISCOVERY_DOMAIN_LIMIT,
  type AddCompetitorSkipReason,
  type AddDiscoveredResult,
  type DiscoveredDomain,
  type DiscoveredDomainStatus,
  type DiscoveryInput,
  type DiscoveryOpened,
  type DiscoveryResult,
  type DiscoveryResultType,
  type ResearchEstimate,
} from "~~/shared/types/competitor-research";
import { AGGREGATOR_DOMAIN_BLOCKLIST } from "~~/shared/utils/aggregator-domain-blocklist";
import {
  comparableHost,
  isGeneralSite,
  isWithinDomain,
  parseDiscoveryKeywords,
  parseDomainInput,
  parseExcludedDomains,
  parseResultTypes,
} from "~~/shared/utils/competitor-research";

import { resolveCompetitorMarket, marketOf } from "./competitor-market";
import { recordSearch } from "./history";
import { linkSearchAnswers } from "./search-answers";
import {
  forOwner,
  ownerAmountsVisible,
  shownAmount,
  agreedCeiling,
  type CostCeiling,
} from "#server/services/spend/owner-amounts";
import { getCompetitorLimit } from "./project-context";

const log = componentLogger("competitorDiscovery");

/** Kind of the shared research history (`research_searches`). */
export const DISCOVERY_RESEARCH_KIND = "competitors";

export type DiscoveryCallOptions = CostCeiling;

/** What was asked, stored with the search so reopening sends the same request. */
export type StoredDiscoveryParams = {
  keywords: string[];
  locationCode: number;
  languageCode: string;
  resultTypes: DiscoveryResultType[];
  excludeDomains: string[];
  useBlocklist: boolean;
};

type Resolved = {
  actor: Actor;
  project: ProjectRow;
  ctx: ProviderCallContext;
  params: StoredDiscoveryParams;
  market: Awaited<ReturnType<typeof resolveCompetitorMarket>>;
  call: SerpCompetitorsParams;
};

function refuse(error: {
  status: number;
  code: string;
  message: string;
  data?: Record<string, unknown>;
}): never {
  throw new ServiceError(error.status, error.message, {
    code: error.code,
    ...error.data,
  });
}

/**
 * Ownership first (404), then the input (400), then the market (400 or 422), so
 * a foreign project never learns anything from a message and no provider call
 * is made for a request that would fail.
 */
async function resolveDiscovery(
  actor: Actor,
  project: ProjectRow,
  input: DiscoveryInput,
): Promise<Resolved> {
  const keywords = parseDiscoveryKeywords(input.keywords);
  if (!keywords.ok) refuse(keywords);
  const types = parseResultTypes(input.resultTypes);
  if (!types.ok) refuse(types);
  const excluded = parseExcludedDomains(input.excludeDomains);
  if (!excluded.ok) refuse(excluded);
  if (
    input.useBlocklist !== undefined &&
    typeof input.useBlocklist !== "boolean"
  ) {
    throw new ServiceError(400, "useBlocklist is true or false", {
      code: "invalid_blocklist_switch",
    });
  }
  const market = await resolveCompetitorMarket(project, input);
  const params: StoredDiscoveryParams = {
    keywords: keywords.keywords,
    locationCode: market.locationCode,
    languageCode: market.languageCode,
    resultTypes: types.types,
    excludeDomains: excluded.hosts,
    useBlocklist: input.useBlocklist ?? true,
  };
  return {
    actor,
    project,
    ctx: {
      actor,
      projectCuid: project.cuid,
      feature: "competitor_research",
    },
    params,
    market,
    call: {
      keywords: params.keywords,
      locationCode: market.nationalLocationCode,
      languageCode: market.languageCode,
      itemTypes: params.resultTypes,
    },
  };
}

function toEstimate(
  estimate: ProviderCallEstimate,
  visible: boolean,
): ResearchEstimate {
  return {
    expectedUsd: shownAmount(estimate.expectedUsd, visible),
    maxUsd: shownAmount(estimate.maxUsd, visible),
    units: estimate.cached ? 0 : estimate.units,
    assumptions: estimate.assumptions,
    pricesAsOf: estimate.pricesAsOf ?? null,
    cached: estimate.cached,
    amountsVisible: visible,
  };
}

/** The price of the request; a retry held back after a billed failure is not sent, and the estimate says so. */
async function priced(r: Resolved): Promise<ProviderCallEstimate> {
  const estimate = await fetchSerpCompetitors.estimate(r.ctx, r.call);
  if (!estimate.cached && (await fetchSerpCompetitors.blocked(r.ctx, r.call))) {
    return {
      ...estimate,
      assumptions: [...estimate.assumptions, { key: "retryBlocked" }],
    };
  }
  return estimate;
}

/** What a search would cost: no provider call, no write. 0 when the cache would answer. */
export async function estimateCompetitorDiscovery(
  actor: Actor,
  projectCuid: string,
  input: DiscoveryInput,
): Promise<ResearchEstimate> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const r = await resolveDiscovery(actor, project, input);
  const visible = await ownerAmountsVisible(actor);
  return toEstimate(await priced(r), visible);
}

const BLOCKLIST_HOSTS = AGGREGATOR_DOMAIN_BLOCKLIST.map((domain) =>
  comparableHost(domain),
);

function compareDomains(a: DiscoveredDomain, b: DiscoveredDomain): number {
  const shared = (b.sharedKeywords ?? -1) - (a.sharedKeywords ?? -1);
  if (shared !== 0) return shared;
  const visibility =
    (b.providerVisibility ?? -1) - (a.providerVisibility ?? -1);
  if (visibility !== 0) return visibility;
  return a.domain < b.domain ? -1 : a.domain > b.domain ? 1 : 0;
}

type Standing = {
  own: string;
  tracked: Set<string>;
  declined: Set<string>;
};

async function loadStanding(project: ProjectRow): Promise<Standing> {
  const [tracked, declined] = await Promise.all([
    trackedCompetitorRepo.listDomainsByProject(project.id),
    trackedCompetitorRepo.listDeclinedDomainsByProject(project.id),
  ]);
  return {
    own: comparableHost(projectDomain(project.rootUrl)),
    tracked: new Set(tracked.map((row) => comparableHost(row.domain))),
    declined: new Set(declined.map((row) => comparableHost(row.domain))),
  };
}

/**
 * One domain from the rows that name it (`a.de` and `www.a.de` are one host
 * after normalisation). When every row says which positions it holds per
 * keyword, the merge is exact: the keywords are the union, the position per
 * keyword the best one, and the traffic and visibility add up (visibility to at
 * most 1). A row without
 * that detail cannot be merged exactly: the row with more shared keywords is
 * kept as it is rather than a guess.
 */
function mergeRows(
  host: string,
  rows: readonly SerpCompetitorItem[],
): DomainFigures {
  if (rows.length === 1) return figuresOf(rows[0]!);
  if (rows.every((row) => row.keywordPositions !== null)) {
    const best = new Map<string, number>();
    for (const row of rows) {
      for (const [keyword, positions] of Object.entries(
        row.keywordPositions!,
      )) {
        const top = Math.min(...positions);
        const known = best.get(keyword);
        if (known === undefined || top < known) best.set(keyword, top);
      }
    }
    const sum = (pick: (row: SerpCompetitorItem) => number | null) =>
      rows.some((row) => pick(row) !== null)
        ? rows.reduce((total, row) => total + (pick(row) ?? 0), 0)
        : null;
    const visibility = sum((row) => row.visibility);
    return {
      // A share of the keywords: a keyword both spellings rank for would count twice.
      providerVisibility: visibility === null ? null : Math.min(1, visibility),
      estimatedTraffic: sum((row) => row.estimatedTraffic),
      avgPosition:
        best.size === 0
          ? null
          : [...best.values()].reduce((a, b) => a + b, 0) / best.size,
      sharedKeywords: best.size,
    };
  }
  log.warn(
    { host, rows: rows.length },
    "rows of one domain without positions per keyword: kept the larger one",
  );
  const largest = [...rows].sort(
    (a, b) => (b.sharedKeywords ?? -1) - (a.sharedKeywords ?? -1),
  )[0]!;
  return figuresOf(largest);
}

type DomainFigures = Pick<
  DiscoveredDomain,
  "providerVisibility" | "estimatedTraffic" | "avgPosition" | "sharedKeywords"
>;

function figuresOf(row: SerpCompetitorItem): DomainFigures {
  return {
    providerVisibility: row.visibility,
    estimatedTraffic: row.estimatedTraffic,
    avgPosition: row.avgPosition,
    sharedKeywords: row.sharedKeywords,
  };
}

/** The tracked competitor this host is a subdomain of, if any. */
function trackedParentOf(host: string, tracked: ReadonlySet<string>) {
  for (const domain of tracked) {
    if (domain !== host && isWithinDomain(host, domain)) return domain;
  }
  return null;
}

/**
 * The returned domains with the server-side exclusions applied. Exclusions and
 * the block list are not part of the request, so changing them reads the same
 * cache row. Both compare domains after `parseResearchTarget` on both sides.
 *
 * - Rows of one host (`a.de`, `www.a.de`) are merged, not dropped.
 * - The own domain is always shown (marked, for comparison).
 * - An excluded domain, or one below it, is hidden whatever its status.
 * - The block list hides only domains that are still new: a competitor the
 *   user tracks or declined has been decided on, and stays visible.
 * - A subdomain of a tracked competitor stays its own row and names the parent.
 */
export function shapeDiscoveredDomains(
  rows: readonly SerpCompetitorItem[],
  standing: Standing,
  params: Pick<StoredDiscoveryParams, "excludeDomains" | "useBlocklist">,
): {
  domains: DiscoveredDomain[];
  hiddenByBlocklist: number;
  hiddenByExclusion: number;
} {
  const byHost = new Map<string, SerpCompetitorItem[]>();
  for (const row of rows) {
    const host = comparableHost(row.domain);
    byHost.set(host, [...(byHost.get(host) ?? []), row]);
  }
  const domains: DiscoveredDomain[] = [];
  let hiddenByBlocklist = 0;
  let hiddenByExclusion = 0;
  for (const [host, group] of byHost) {
    const status: DiscoveredDomainStatus = isWithinDomain(host, standing.own)
      ? "own"
      : standing.tracked.has(host)
        ? "tracked"
        : standing.declined.has(host)
          ? "declined"
          : "new";
    if (status !== "own") {
      if (
        params.excludeDomains.some((excluded) => isWithinDomain(host, excluded))
      ) {
        hiddenByExclusion += 1;
        continue;
      }
      if (
        status === "new" &&
        params.useBlocklist &&
        BLOCKLIST_HOSTS.some((blocked) => isWithinDomain(host, blocked))
      ) {
        hiddenByBlocklist += 1;
        continue;
      }
    }
    domains.push({
      domain: host,
      ...mergeRows(host, group),
      status,
      trackedParent:
        status === "tracked" ? null : trackedParentOf(host, standing.tracked),
      generalSite: isGeneralSite(host),
    });
  }
  domains.sort(compareDomains);
  return { domains, hiddenByBlocklist, hiddenByExclusion };
}

function searchLabel(r: Resolved): string {
  const { keywords } = r.params;
  const shown = keywords.slice(0, 3).join(", ");
  const more = keywords.length > 3 ? ` +${keywords.length - 3}` : "";
  const market = r.market.locationName ?? String(r.market.locationCode);
  return `${shown}${more} · ${market}`;
}

/**
 * Records the search: what was asked, once per search, with the cost of every
 * run added up. The money is spent either way, so a failure here is logged and
 * the answer is still returned without a cuid. Views (exclusions, the block
 * list) are stored but are not part of the search's identity: another
 * exclusion list reads the same cache row and makes no second entry.
 */
async function recordDiscovery(
  r: Resolved,
  rows: number,
  costUsd: number,
  answerKey: string | null = null,
): Promise<string | null> {
  try {
    const { excludeDomains: _x, useBlocklist: _b, ...identity } = r.params;
    const saved = await recordSearch({
      projectId: r.project.id,
      actor: r.actor,
      kind: DISCOVERY_RESEARCH_KIND,
      params: r.params,
      identity,
      label: searchLabel(r),
      // A failed run (0 rows) keeps the count of the earlier one.
      resultRows: rows > 0 ? rows : undefined,
      costUsd,
      answerKeys: [answerKey],
    });
    return saved.cuid;
  } catch (error) {
    log.error({ err: error }, "could not record a competitor discovery search");
    return null;
  }
}

async function buildResult(
  r: Resolved,
  answer: SerpCompetitorsAnswer,
  meta: {
    costUsd: number;
    cached: boolean;
    fetchedAt: Date;
    stale: boolean;
    searchCuid: string | null;
    visible: boolean;
  },
): Promise<DiscoveryResult> {
  const standing = await loadStanding(r.project);
  const shaped = shapeDiscoveredDomains(answer.rows, standing, r.params);
  return {
    providerTotal: answer.total,
    market: marketOf(r.market),
    keywordsUsed: r.params.keywords,
    resultTypes: r.params.resultTypes,
    ...shaped,
    costUsd: shownAmount(meta.costUsd, meta.visible),
    amountsVisible: meta.visible,
    cached: meta.cached,
    fetchedAt: meta.fetchedAt.toISOString(),
    stale: meta.stale,
    searchCuid: meta.searchCuid,
  };
}

/**
 * Finds the domains that rank for the keywords. One provider request through
 * the gateway (cache, ledger, spend guard). A request above `maxCostUsd` is 422
 * `cost_above_max`, a project or instance over its limit 402
 * `spend_limit_reached`; nothing is sent in either case. A request the provider
 * bills although it fails is recorded with its cost, so the stored figure is
 * what the ledger holds, and then raised.
 */
export async function runCompetitorDiscovery(
  actor: Actor,
  projectCuid: string,
  input: DiscoveryInput,
  options: DiscoveryCallOptions = {},
): Promise<DiscoveryResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const r = await resolveDiscovery(actor, project, input);
  const visible = await ownerAmountsVisible(actor);

  const maxCostUsd = await agreedCeiling(actor, options, () =>
    fetchSerpCompetitors.estimate(r.ctx, r.call),
  );
  let result;
  try {
    result = await fetchSerpCompetitors(r.ctx, r.call, { maxCostUsd });
  } catch (error) {
    if (error instanceof ProviderError && (error.billedUsd ?? 0) > 0) {
      await recordDiscovery(r, 0, error.billedUsd ?? 0);
    }
    throw forOwner(error, visible);
  }
  const searchCuid = await recordDiscovery(
    r,
    result.data.rows.length,
    result.costUsd,
    result.answerKey,
  );
  return buildResult(r, result.data, {
    costUsd: result.costUsd,
    cached: result.cached,
    fetchedAt: result.fetchedAt,
    stale: false,
    searchCuid,
    visible,
  });
}

function storedParamsOf(
  row: researchSearchRepo.ResearchSearchRow,
): StoredDiscoveryParams {
  return row.params as StoredDiscoveryParams;
}

/**
 * Reopens a search from its stored answer: the full result, `cached` and free,
 * with `stale` once it is past its cache time. Only when nothing is stored any
 * more the answer is `expired` with the price of searching again. A read never
 * pays, never needs credentials and writes no ledger entry.
 */
export async function openCompetitorDiscovery(
  actor: Actor,
  projectCuid: string,
  searchCuid: string,
  options: { touch?: boolean } = {},
): Promise<DiscoveryOpened> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const row = await researchSearchRepo.findByCuid(project.id, searchCuid);
  if (!row || row.kind !== DISCOVERY_RESEARCH_KIND) {
    throw new ServiceError(404, "Search not found");
  }
  const stored = storedParamsOf(row);
  const r = await resolveDiscovery(actor, project, {
    keywords: stored.keywords,
    locationCode: stored.locationCode,
    languageCode: stored.languageCode,
    resultTypes: stored.resultTypes,
    excludeDomains: stored.excludeDomains,
    useBlocklist: stored.useBlocklist,
  });
  const visible = await ownerAmountsVisible(actor);
  const hit = await fetchSerpCompetitors.peek(r.ctx, r.call, {
    allowExpired: true,
  });
  if (!hit) {
    return {
      expired: true,
      search: { cuid: row.cuid },
      estimate: toEstimate(await priced(r), visible),
    };
  }
  if (options.touch !== false) await researchSearchRepo.touch(row.id);
  await linkSearchAnswers(project.id, row.id, [hit.answerKey]);
  return {
    expired: false,
    result: await buildResult(r, hit.data, {
      costUsd: 0,
      cached: true,
      fetchedAt: hit.fetchedAt,
      stale: hit.stale,
      searchCuid: row.cuid,
      visible,
    }),
  };
}

/**
 * Adds discovered domains to the competitor board (the existing
 * `addCompetitor`). Nothing is dropped silently: a domain that is the own site,
 * declined, already on the board, over the project's limit or not a valid
 * domain is reported with its reason, and the others are added. A declined
 * domain is never added by this path; whoever wants one back adds it by hand on
 * the board.
 */
export async function addDiscoveredCompetitors(
  actor: Actor,
  projectCuid: string,
  domains: unknown,
): Promise<AddDiscoveredResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  if (!Array.isArray(domains) || domains.length === 0) {
    throw new ServiceError(400, "Choose at least one domain", {
      code: "invalid_domains",
    });
  }
  if (domains.length > DISCOVERY_DOMAIN_LIMIT) {
    throw new ServiceError(
      400,
      `At most ${DISCOVERY_DOMAIN_LIMIT} domains at once`,
      { code: "too_many_domains", limit: DISCOVERY_DOMAIN_LIMIT },
    );
  }

  const limit = await getCompetitorLimit(project.id);
  const added: AddDiscoveredResult["added"] = [];
  const skipped: AddDiscoveredResult["skipped"] = [];
  const skip = (domain: string, reason: AddCompetitorSkipReason) =>
    skipped.push({ domain, reason });

  // The count of the board and the inserts are one transaction under the
  // project's competitor lock, so adds that start together cannot pass the limit.
  await trackedCompetitorRepo.withCompetitorLock(project.id, async () => {
    const standing = await loadStanding(project);
    let free = Math.max(0, limit - standing.tracked.size);
    const handled = new Set<string>();
    for (const item of domains) {
      const typed = typeof item === "string" ? item : String(item);
      const parsed = parseDomainInput(item);
      if (!parsed.ok) {
        skip(typed, "invalid");
        continue;
      }
      const host = parsed.host;
      if (handled.has(host)) continue;
      handled.add(host);
      if (isWithinDomain(host, standing.own)) skip(host, "own");
      else if (standing.declined.has(host)) skip(host, "declined");
      else if (standing.tracked.has(host)) skip(host, "already_tracked");
      else if (free <= 0) skip(host, "limit_reached");
      else {
        const row = await trackedCompetitorRepo.insertIgnoringDuplicate({
          projectId: project.id,
          domain: normalizeDomain(host),
          label: null,
        });
        if (row) {
          added.push({ domain: row.domain, id: row.cuid });
          free -= 1;
        } else {
          // Added on the board by hand while this ran.
          skip(host, "already_tracked");
        }
      }
    }
  });
  return { added, skipped, limit };
}
