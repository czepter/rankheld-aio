import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as researchSearchRepo from "#server/repositories/research-search.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import type { ProjectRow } from "#server/repositories/project.repo";
import { componentLogger } from "#server/infra/logger";
import type { Actor } from "#server/services/context";
import { isSystemContext } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { domainResearchEstimate } from "#server/services/provider/calls/domain-research-price";
import { assertProviderConfigured } from "#server/services/provider/configured";
import {
  CostAboveMaxError,
  ProviderError,
} from "#server/services/provider/errors";
import type { RankedKeywordItem } from "#server/services/provider/calls/domain-research-parse";
import type { ProviderCallContext } from "#server/services/provider/types";
import { projectDomain } from "#server/services/serp/constants";
import { checkSpend } from "#server/services/spend/check";
import { subtractDaysIso } from "#server/utils/date-window";
import {
  GAP_BLOCK_ROWS,
  GAP_MAX_BRAND_TERMS,
  GAP_MAX_COMPETITORS,
  GAP_ROWS_PER_DOMAIN,
  GAP_SORT_KEYS,
  GAP_VIEWS,
  type GapDomainInfo,
  type GapEstimate,
  type GapGscFigures,
  type GapGscWindow,
  type GapInput,
  type GapOpened,
  type GapResult,
  type GapRow,
  type GapRowsPerDomain,
  type GapViewState,
  type ResearchErrorInfo,
} from "~~/shared/types/competitor-research";
import {
  isWithinDomain,
  parseDomainInput,
  parseDomainList,
} from "~~/shared/utils/competitor-research";
import {
  GAP_GSC_WINDOW_DAYS,
  buildGapRows,
  countGapRows,
  type GapList,
} from "~~/shared/utils/keyword-gap";
import { DOMAIN_RESEARCH_PRICES } from "~~/shared/utils/domain-research-prices";
import { hasUnsafeText } from "~~/shared/utils/text-safety";
import {
  type BrandMatchSpec,
  classifyBrand,
  isShortBrandTerm,
  matchesBrandException,
} from "~~/shared/utils/brand-match";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";

import { brandLabels } from "./brand-terms";
import { marketOf, resolveCompetitorMarket } from "./competitor-market";
import {
  RunBudget,
  loadGap,
  peekFetcher,
  runFetcher,
  storedFetcher,
  summarizeDomain,
  worstCaseBlocks,
  type BlockFetcher,
  type BlockOutcome,
  type DomainLoad,
  type DomainSummary,
  type GapTarget,
} from "./gap-blocks";
import { hashSearchIdentity, recordSearch } from "./history";
import {
  forOwner,
  ownerAmountsVisible,
  shownAmount,
  agreedCeiling,
  type CostCeiling,
} from "#server/services/spend/owner-amounts";
import { getProjectBrandSpec } from "./project-context";
import { listSavedKeywordSet } from "./saved-markers";
import { linkSearchAnswers } from "./search-answers";

const log = componentLogger("keywordGap");

/** Kind of the shared research history (`research_searches`). */
export const KEYWORD_GAP_KIND = "keyword_gap";

export type GapCallOptions = CostCeiling;

/** What was asked, stored with the search so reopening sends the same requests. */
export type StoredGapParams = {
  /** The own host at the time of the search: an entry reopens after the project's domain changed. */
  ownHost: string;
  competitors: string[];
  locationCode: number;
  languageCode: string;
  rowsPerDomain: GapRowsPerDomain;
  /** The table the user looked at: stored, never part of the identity. */
  view: GapViewState | null;
};

type Resolved = {
  actor: Actor;
  project: ProjectRow;
  ctx: ProviderCallContext;
  market: Awaited<ReturnType<typeof resolveCompetitorMarket>>;
  ownHost: string;
  competitors: string[];
  rowsPerDomain: GapRowsPerDomain;
  view: GapViewState | null;
  targets: GapTarget[];
};

function invalid(
  code: string,
  message: string,
  data: Record<string, unknown> = {},
) {
  return new ServiceError(400, message, { code, ...data });
}

function checkRange(name: string, range: unknown): void {
  if (range === undefined) return;
  const bad = () => invalid("invalid_view", `The ${name} range needs numbers`);
  if (typeof range !== "object" || range === null || Array.isArray(range)) {
    throw bad();
  }
  for (const bound of [
    (range as Record<string, unknown>).min,
    (range as Record<string, unknown>).max,
  ]) {
    if (
      bound !== undefined &&
      (typeof bound !== "number" || !Number.isFinite(bound))
    ) {
      throw bad();
    }
  }
}

/**
 * The view stored with a search (tab, sort, filter), so reopening shows the
 * same table. Checked like any input: unknown keys and control characters are
 * refused, at most 20 brand terms.
 */
function checkView(view: unknown): GapViewState | null {
  if (view === undefined || view === null) return null;
  if (typeof view !== "object" || Array.isArray(view)) {
    throw invalid("invalid_view", "The view is invalid");
  }
  const v = view as GapViewState;
  if (
    v.tab !== undefined &&
    !(GAP_VIEWS as readonly string[]).includes(v.tab)
  ) {
    throw invalid("invalid_view", "Unknown tab");
  }
  if (
    v.sort !== undefined &&
    !(GAP_SORT_KEYS as readonly string[]).includes(v.sort)
  ) {
    throw invalid("invalid_view", "Unknown sort");
  }
  if (
    v.direction !== undefined &&
    v.direction !== "asc" &&
    v.direction !== "desc"
  ) {
    throw invalid("invalid_view", "Unknown sort direction");
  }
  const f = v.filter;
  if (f !== undefined) {
    for (const text of [f.q, f.exclude]) {
      if (
        text !== undefined &&
        (typeof text !== "string" || text.length > 1000 || hasUnsafeText(text))
      ) {
        throw invalid("invalid_view", "A filter text is invalid");
      }
    }
    if (f.hideUncertain !== undefined && typeof f.hideUncertain !== "boolean") {
      throw invalid("invalid_view", "hideUncertain is true or false");
    }
    checkRange("volume", f.volume);
    checkRange("difficulty", f.difficulty);
    checkRange("own rank", f.ownRank);
    checkRange("best competitor rank", f.bestCompetitorRank);
    if (f.brandTerms !== undefined) {
      if (!Array.isArray(f.brandTerms)) {
        throw invalid("invalid_view", "The brand terms must be a list");
      }
      if (f.brandTerms.length > GAP_MAX_BRAND_TERMS) {
        throw invalid(
          "too_many_brand_terms",
          `At most ${GAP_MAX_BRAND_TERMS} brand terms`,
          { limit: GAP_MAX_BRAND_TERMS },
        );
      }
      for (const term of f.brandTerms) {
        if (
          typeof term !== "string" ||
          term.length > 200 ||
          hasUnsafeText(term)
        ) {
          throw invalid("invalid_view", "A brand term is invalid");
        }
      }
    }
  }
  return v;
}

/**
 * Ownership first (404), then the input (400), then the market (400 or 422), so
 * a foreign project never learns anything from a message and no provider call
 * is made for a request that would fail.
 */
async function resolveGap(
  actor: Actor,
  project: ProjectRow,
  input: GapInput,
  /** The own host a stored search was made with; the project's domain for a new one. */
  storedOwnHost?: string,
): Promise<Resolved> {
  const own = parseDomainInput(storedOwnHost ?? projectDomain(project.rootUrl));
  if (!own.ok) {
    throw new ServiceError(
      422,
      "The project's own domain is not a valid domain",
      {
        code: "own_domain_invalid",
      },
    );
  }
  const list = parseDomainList(input.competitors, {
    max: GAP_MAX_COMPETITORS,
    min: 1,
    tooManyCode: "too_many_competitors",
    tooManyMessage: `Compare with at most ${GAP_MAX_COMPETITORS} competitors`,
    invalidCode: "invalid_competitor",
  });
  if (!list.ok) {
    throw new ServiceError(list.status, list.message, {
      code: list.code,
      ...list.data,
    });
  }
  for (const host of list.hosts) {
    if (isWithinDomain(host, own.host) || isWithinDomain(own.host, host)) {
      throw invalid(
        "own_domain_as_competitor",
        "The own domain cannot be its own competitor",
        { domain: host },
      );
    }
  }
  const rowsPerDomain = input.rowsPerDomain ?? 1000;
  if (!(GAP_ROWS_PER_DOMAIN as readonly number[]).includes(rowsPerDomain)) {
    throw invalid(
      "invalid_rows_per_domain",
      "Rows per domain is 1,000 or 3,000",
    );
  }
  const view = checkView(input.view);
  const market = await resolveCompetitorMarket(project, input);
  return {
    actor,
    project,
    ctx: { actor, projectCuid: project.cuid, feature: "competitor_research" },
    market,
    ownHost: own.host,
    competitors: list.hosts,
    rowsPerDomain: rowsPerDomain as GapRowsPerDomain,
    view,
    targets: [
      { host: own.host, role: "own" },
      ...list.hosts.map((host): GapTarget => ({ host, role: "competitor" })),
    ],
  };
}

type RawPrice = { expectedUsd: number; maxUsd: number; units: number };

/**
 * What finishing the walk would cost: every missing block at its price. A
 * domain whose first block is not cached has an unknown total, so the blocks
 * behind it are priced at their worst, a full block each.
 */
function priceMissing(
  summaries: readonly DomainSummary[],
  rowsPerDomain: number,
): RawPrice {
  const price: RawPrice = { expectedUsd: 0, maxUsd: 0, units: 0 };
  for (const summary of summaries) {
    price.expectedUsd += summary.missingUsd.expectedUsd;
    price.maxUsd += summary.missingUsd.maxUsd;
    price.units += summary.missingUsd.units;
    if (summary.status === "not_loaded" || summary.status === "failed") {
      const full = domainResearchEstimate(GAP_BLOCK_ROWS);
      const behind = worstCaseBlocks(rowsPerDomain) - 1;
      price.expectedUsd += full.expectedUsd * behind;
      price.maxUsd += full.maxUsd * behind;
      price.units += behind;
    }
  }
  return price;
}

function toEstimate(
  r: Resolved,
  loads: readonly DomainLoad[],
  summaries: readonly DomainSummary[],
  visible: boolean,
): GapEstimate {
  const price = priceMissing(summaries, r.rowsPerDomain);
  const roundUsd = (value: number) => Math.round(value * 1e8) / 1e8;
  const allCached = price.units === 0;
  return {
    expectedUsd: shownAmount(roundUsd(price.expectedUsd), visible),
    maxUsd: shownAmount(roundUsd(price.maxUsd), visible),
    units: price.units,
    assumptions: allCached
      ? [{ key: "cached" as const }]
      : [
          { key: "labsRows", params: { rows: GAP_BLOCK_ROWS } },
          ...(summaries.some(
            (s) => s.status === "not_loaded" || s.status === "failed",
          )
            ? [{ key: "gapTotalUnknown" as const }]
            : []),
          ...(loads.some((load) =>
            load.blocks.some(
              (block) => block?.kind === "missing" && block.blocked,
            ),
          )
            ? [{ key: "retryBlocked" as const }]
            : []),
        ],
    pricesAsOf: DOMAIN_RESEARCH_PRICES.asOf,
    cached: allCached,
    amountsVisible: visible,
    domains: loads.map((load, i) => {
      const summary = summaries[i]!;
      const unknown =
        summary.status === "not_loaded" || summary.status === "failed";
      const blocks = unknown
        ? worstCaseBlocks(r.rowsPerDomain)
        : Math.max(load.planned, 1);
      return {
        domain: load.target.host,
        role: load.target.role,
        blocks,
        cachedBlocks: load.blocks.filter((block) => block?.kind === "ok")
          .length,
        blocksUncertain: unknown,
      };
    }),
  };
}

function rawPrice(r: Resolved, summaries: readonly DomainSummary[]): RawPrice {
  const price = priceMissing(summaries, r.rowsPerDomain);
  const roundUsd = (value: number) => Math.round(value * 1e8) / 1e8;
  return {
    expectedUsd: roundUsd(price.expectedUsd),
    maxUsd: roundUsd(price.maxUsd),
    units: price.units,
  };
}

async function readWalk(r: Resolved, fetcher: BlockFetcher) {
  const loads = await loadGap(r.targets, r.rowsPerDomain, fetcher, {
    stopOnFailure: false,
  });
  const summaries = loads.map((load) => summarizeDomain(load, r.rowsPerDomain));
  return { loads, summaries };
}

/** What a run would get for free: the price is read from this, never from `storedWalk`. */
const peekWalk = (r: Resolved) => readWalk(r, peekFetcher(r.ctx, r.market));

/** What was paid for, expired or not: what a reopened search shows. */
const storedWalk = (r: Resolved) =>
  readWalk(r, storedFetcher(r.ctx, r.market, r.project.id));

type OkBlock = Extract<BlockOutcome, { kind: "ok" }>;

function okBlocks(blocks: readonly BlockOutcome[]): OkBlock[] {
  return blocks.filter((block): block is OkBlock => block?.kind === "ok");
}

function oldest(blocks: readonly OkBlock[]): string | null {
  return blocks.length > 0
    ? new Date(
        Math.min(...blocks.map((block) => block.fetchedAt.getTime())),
      ).toISOString()
    : null;
}

function answerKeysOf(loads: readonly DomainLoad[]): (string | null)[] {
  return loads.flatMap((load) =>
    okBlocks(load.blocks).map((block) => block.answerKey),
  );
}

/**
 * Every keyword row stored of a comparison, expired or not, each with the date
 * of its block, for saving them: never a paid call.
 */
export async function peekGapKeywords(
  actor: Actor,
  project: ProjectRow,
  searchCuid: string,
): Promise<{
  market: Resolved["market"];
  rows: (RankedKeywordItem & { fetchedAt: Date })[];
}> {
  const row = await researchSearchRepo.findByCuid(project.id, searchCuid);
  if (!row || row.kind !== KEYWORD_GAP_KIND) {
    throw new ServiceError(404, "Search not found");
  }
  const stored = storedParamsOf(row);
  const r = await resolveGap(
    actor,
    project,
    {
      competitors: stored.competitors,
      locationCode: stored.locationCode,
      languageCode: stored.languageCode,
      rowsPerDomain: stored.rowsPerDomain,
    },
    stored.ownHost,
  );
  const { loads } = await storedWalk(r);
  const rows = loads.flatMap((load) =>
    load.blocks.flatMap((block) =>
      block?.kind === "ok"
        ? block.rows.map((item) => ({ ...item, fetchedAt: block.fetchedAt }))
        : [],
    ),
  );
  return { market: r.market, rows };
}

/** What a run would cost: no provider call and no write. 0 when the cache holds every block. */
export async function estimateKeywordGap(
  actor: Actor,
  projectCuid: string,
  input: GapInput,
): Promise<GapEstimate> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const r = await resolveGap(actor, project, input);
  const visible = await ownerAmountsVisible(actor);
  const { loads, summaries } = await peekWalk(r);
  return toEstimate(r, loads, summaries, visible);
}

function errorInfo(error: ServiceError): ResearchErrorInfo {
  const code =
    typeof error.data?.code === "string"
      ? error.data.code
      : `http_${error.statusCode}`;
  return {
    code,
    message:
      error instanceof ProviderError || error.statusCode >= 500
        ? "The data provider failed"
        : error.message,
  };
}

async function loadGsc(
  project: ProjectRow,
  queries: string[],
): Promise<{
  connected: boolean;
  window: GapGscWindow | null;
  figures: Map<string, GapGscFigures>;
}> {
  const properties = await gscPropertyRepo.findByProjectIds([project.id]);
  if (properties.length === 0) {
    return { connected: false, window: null, figures: new Map() };
  }
  const latest = await gscDailyRepo.latestDateByProjectId(project.id);
  if (!latest) return { connected: false, window: null, figures: new Map() };
  const window = {
    from: subtractDaysIso(latest, GAP_GSC_WINDOW_DAYS - 1),
    to: latest,
  };
  const rows = await gscDailyQueryRepo.impressionsByQueries(
    properties.map((property) => property.id),
    queries,
    window.from,
    window.to,
  );
  const figures = new Map<string, GapGscFigures>();
  for (const row of rows) {
    // Compared after normalisation on both sides.
    const key = normalizeSerpKeyword(row.query);
    const known = figures.get(key);
    if (known) {
      const impressions = known.impressions + row.impressions;
      figures.set(key, {
        impressions,
        clicks: known.clicks + row.clicks,
        position:
          known.position !== null && row.position !== null
            ? (known.position * known.impressions +
                row.position * row.impressions) /
              impressions
            : (known.position ?? row.position),
      });
    } else {
      figures.set(key, {
        impressions: row.impressions,
        clicks: row.clicks,
        position: row.position,
      });
    }
  }
  return { connected: true, window, figures };
}

/**
 * The terms the filter may match as substrings: the project's names and
 * "contains" rules, then the compared domains, whose names keep their places
 * however many rules there are. A domain name that a narrower rule or a
 * "not brand" rule is about stays out; `GapRow.brand` carries those rules.
 */
function suggestedBrandTerms(r: Resolved, spec: BrandMatchSpec): string[] {
  const contains = (rule: BrandMatchSpec["rules"][number]) =>
    rule.effect === "brand" && rule.mode === "contains";
  const narrower = new Set(
    spec.rules
      .filter((rule) => !contains(rule))
      .map((rule) => normalizeSerpKeyword(rule.term)),
  );
  const labels = brandLabels(
    [r.ownHost, ...r.competitors],
    GAP_MAX_BRAND_TERMS,
  ).filter((label) => !narrower.has(label));
  const names = new Set(
    [...spec.terms, ...spec.rules.filter(contains).map((rule) => rule.term)]
      .filter((term) => !isShortBrandTerm(term))
      .map((term) => normalizeSerpKeyword(term))
      .filter((term) => term !== "" && !labels.includes(term)),
  );
  return [
    ...[...names].slice(0, GAP_MAX_BRAND_TERMS - labels.length),
    ...labels,
  ];
}

function withBrand(row: GapRow, spec: BrandMatchSpec): GapRow {
  if (matchesBrandException(row.keyword, spec)) {
    return { ...row, brand: "exception" };
  }
  return classifyBrand(row.keyword, spec) === "brand"
    ? { ...row, brand: "brand" }
    : row;
}

type Walk = { loads: DomainLoad[]; summaries: DomainSummary[] };

async function buildResult(
  r: Resolved,
  walk: Walk,
  meta: {
    costUsd: number;
    searchCuid: string | null;
    visible: boolean;
  },
): Promise<GapResult> {
  const { loads, summaries } = walk;
  // A list is usable when some block is loaded, and exhaustive when it is
  // complete, from one fetch and holds every row the provider has: a keyword
  // that is not in a list that is cut off or pieced together may still be
  // ranked by that domain.
  const listOf = (i: number): GapList | null => {
    const summary = summaries[i]!;
    return summary.status === "complete" || summary.status === "partial"
      ? {
          rows: summary.rows,
          exhaustive:
            summary.status === "complete" &&
            !summary.truncated &&
            summary.oneFetch,
        }
      : null;
  };
  const ownList = listOf(0);
  const competitorLists = r.competitors.map((_, i) => listOf(i + 1));

  const keys = new Set<string>();
  for (const list of [ownList, ...competitorLists]) {
    for (const row of list?.rows ?? []) {
      const key = normalizeSerpKeyword(row.keyword);
      if (key !== "") keys.add(key);
    }
  }
  const keyList = [...keys];
  const [gsc, tracked, saved, brandSpec] = await Promise.all([
    loadGsc(r.project, keyList),
    trackedKeywordRepo.listTrackedInMarket(
      r.project.id,
      r.market.locationCode,
      r.market.languageCode,
      keyList,
    ),
    listSavedKeywordSet(
      r.project.id,
      r.market.locationCode,
      r.market.languageCode,
      keyList,
    ),
    getProjectBrandSpec(r.project.id),
  ]);

  const rows = buildGapRows({
    own: ownList,
    competitors: competitorLists,
    gsc: gsc.figures,
    tracked,
    saved,
  }).map((row) => withBrand(row, brandSpec));

  const domains: GapDomainInfo[] = loads.map((load, i) => {
    const summary = summaries[i]!;
    return {
      domain: load.target.host,
      role: load.target.role,
      status: summary.status,
      loadedRows: summary.loadedRows,
      totalRows: summary.totalRows,
      truncated: summary.truncated,
      missingBlocks: summary.missingBlocks,
      fetchedAt: oldest(okBlocks(load.blocks)),
      stale: okBlocks(load.blocks).some((block) => block.stale),
      ...(summary.error ? { error: errorInfo(summary.error) } : {}),
    };
  });

  const oks = loads.flatMap((load) => okBlocks(load.blocks));

  return {
    market: marketOf(r.market),
    rowsPerDomain: r.rowsPerDomain,
    domains,
    rows,
    ...(({ counts, uncertain, undecided }) => ({
      counts,
      uncertainCounts: uncertain,
      undecided,
    }))(countGapRows(rows)),
    complete: summaries.every((s) => s.status === "complete" && s.oneFetch),
    missing: domains.flatMap((domain) =>
      domain.status === "complete"
        ? []
        : [
            {
              domain: domain.domain,
              reason: domain.status as "failed" | "partial" | "not_loaded",
            },
          ],
    ),
    gscConnected: gsc.connected,
    gscWindow: gsc.window,
    suggestedBrandTerms: suggestedBrandTerms(r, brandSpec),
    view: r.view,
    costUsd: shownAmount(meta.costUsd, meta.visible),
    amountsVisible: meta.visible,
    cached: oks.every((block) => block.cached),
    fetchedAt: oldest(oks),
    stale: oks.some((block) => block.stale),
    searchCuid: meta.searchCuid,
  };
}

function searchLabel(r: Resolved): string {
  const market = r.market.locationName ?? String(r.market.locationCode);
  return `${r.ownHost} ↔ ${r.competitors.join(", ")} · ${market}`;
}

/**
 * Records the search: what was asked, once per comparison, with the cost of
 * every run added up (failed calls included, so the stored figure is what the
 * ledger holds). The money is spent either way, so a failure here is logged and
 * the answer is still returned without a cuid.
 *
 * The number of rows and the view are stored but are not part of the identity.
 * A later, smaller run must not shrink the entry: while the stored blocks of the
 * larger run hold more rows than this run loaded, the entry keeps its row count
 * and the number of rows it was made with, and a run that sends no view keeps
 * the view stored.
 */
async function recordGap(
  r: Resolved,
  rows: number,
  costUsd: number,
  answerKeys: (string | null)[],
): Promise<string | null> {
  try {
    const identity = {
      ownHost: r.ownHost,
      competitors: [...r.competitors].sort(),
      locationCode: r.market.locationCode,
      languageCode: r.market.languageCode,
    };
    const previous = await researchSearchRepo.findByHash(
      r.project.id,
      KEYWORD_GAP_KIND,
      hashSearchIdentity(identity),
    );
    const before = previous ? storedParamsOf(previous) : null;

    let rowsPerDomain = r.rowsPerDomain;
    let resultRows = rows;
    if (before && before.rowsPerDomain > r.rowsPerDomain) {
      const larger = await storedWalk({
        ...r,
        rowsPerDomain: before.rowsPerDomain,
      });
      const kept = larger.summaries.reduce((sum, s) => sum + s.loadedRows, 0);
      if (kept > rows) {
        rowsPerDomain = before.rowsPerDomain;
        resultRows = kept;
      }
    }

    const params: StoredGapParams = {
      ownHost: r.ownHost,
      competitors: r.competitors,
      locationCode: r.market.locationCode,
      languageCode: r.market.languageCode,
      rowsPerDomain,
      view: r.view ?? before?.view ?? null,
    };
    const saved = await recordSearch({
      projectId: r.project.id,
      actor: r.actor,
      kind: KEYWORD_GAP_KIND,
      params,
      identity,
      label: searchLabel(r),
      // A run that loaded nothing keeps the count of the earlier one.
      resultRows: resultRows > 0 ? resultRows : undefined,
      costUsd,
      answerKeys,
    });
    return saved.cuid;
  } catch (error) {
    log.error({ err: error }, "could not record a keyword gap search");
    return null;
  }
}

function spendContext(r: Resolved) {
  return {
    projectId: r.project.id,
    ownerId: r.project.userId,
    userId: isSystemContext(r.actor) ? null : r.actor,
    actorReason: isSystemContext(r.actor) ? r.actor.reason : null,
    feature: "competitor_research" as const,
  };
}

/**
 * Compares the own domain with 1 to 3 competitors. Everything is checked before
 * the first call: the worst case of the whole run (every block it still has to
 * pay for) above `maxCostUsd` is 422 `cost_above_max`, a project or instance
 * over its limit 402 `spend_limit_reached`, and nothing is sent in either case.
 * `maxCostUsd` is then a running budget over every call of the run.
 *
 * The run is completed per domain, not per run. A call that fails stops that
 * domain (and, for the own domain, the whole run, because the gap needs it);
 * what was paid stays in the cache and in the answer, with the domains that are
 * incomplete listed. A run that loaded nothing and paid nothing raises the
 * first failure instead.
 */
export async function runKeywordGap(
  actor: Actor,
  projectCuid: string,
  input: GapInput,
  options: GapCallOptions = {},
): Promise<GapResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const r = await resolveGap(actor, project, input);
  const visible = await ownerAmountsVisible(actor);

  const before = await peekWalk(r);
  const estimate = rawPrice(r, before.summaries);
  const maxCostUsd = await agreedCeiling(actor, options, () => estimate);
  try {
    if (maxCostUsd !== undefined && estimate.maxUsd > maxCostUsd + 1e-9) {
      throw new CostAboveMaxError(estimate.maxUsd, maxCostUsd);
    }
    if (estimate.maxUsd > 0) {
      assertProviderConfigured();
      await checkSpend(spendContext(r), estimate, {
        maxCostUsd: maxCostUsd,
        class: "adhoc",
      });
    }
  } catch (error) {
    throw forOwner(error, visible);
  }

  const budget = new RunBudget(maxCostUsd);
  const loads = await loadGap(
    r.targets,
    r.rowsPerDomain,
    runFetcher(r.ctx, r.market, budget, visible),
    { stopOnFailure: true },
  );
  const summaries = loads.map((load) => summarizeDomain(load, r.rowsPerDomain));

  const nothingLoaded = summaries.every(
    (s) => s.rows.length === 0 && s.status !== "complete",
  );
  if (nothingLoaded && budget.spentUsd === 0) {
    throw (
      summaries.find((s) => s.error)?.error ??
      new ServiceError(502, "No data could be loaded")
    );
  }

  const loadedRows = summaries.reduce((sum, s) => sum + s.loadedRows, 0);
  // Recorded before the Search Console read: the money is spent, and the
  // result must be reopenable whatever happens afterwards.
  const searchCuid = await recordGap(
    r,
    loadedRows,
    budget.spentUsd,
    answerKeysOf(loads),
  );
  return buildResult(
    r,
    { loads, summaries },
    { costUsd: budget.spentUsd, searchCuid, visible },
  );
}

function storedParamsOf(
  row: researchSearchRepo.ResearchSearchRow,
): StoredGapParams {
  return row.params as StoredGapParams;
}

/**
 * Reopens a search from its stored blocks, also after their cache time (then
 * the domain and the result say `stale`). Whatever is stored is shown, per
 * domain: `complete` when every block is there, otherwise the domains that are
 * incomplete are listed. `estimate` is what running it now would cost (expired
 * blocks are paid again), null when a run would be free. Only when no domain
 * has anything left it is `expired`. A read never pays, never needs credentials
 * and writes no ledger entry.
 */
export async function openKeywordGap(
  actor: Actor,
  projectCuid: string,
  searchCuid: string,
  options: { touch?: boolean } = {},
): Promise<GapOpened> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const row = await researchSearchRepo.findByCuid(project.id, searchCuid);
  if (!row || row.kind !== KEYWORD_GAP_KIND) {
    throw new ServiceError(404, "Search not found");
  }
  const stored = storedParamsOf(row);
  const r = await resolveGap(
    actor,
    project,
    {
      competitors: stored.competitors,
      locationCode: stored.locationCode,
      languageCode: stored.languageCode,
      rowsPerDomain: stored.rowsPerDomain,
      view: stored.view ?? undefined,
      // Entries made before the own host was stored use the project's domain.
    },
    stored.ownHost,
  );
  const visible = await ownerAmountsVisible(actor);
  const walk = await storedWalk(r);
  const live = await peekWalk(r);
  const estimate = toEstimate(r, live.loads, live.summaries, visible);
  const usable = walk.summaries.some(
    (s) => s.status === "complete" || s.status === "partial",
  );
  if (!usable) {
    return { expired: true, search: { cuid: row.cuid }, estimate };
  }
  if (options.touch !== false) await researchSearchRepo.touch(row.id);
  await linkSearchAnswers(project.id, row.id, answerKeysOf(walk.loads));
  return {
    expired: false,
    result: await buildResult(r, walk, {
      costUsd: 0,
      searchCuid: row.cuid,
      visible,
    }),
    estimate: estimate.cached ? null : estimate,
  };
}
