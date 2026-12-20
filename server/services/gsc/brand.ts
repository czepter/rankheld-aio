import { createHash } from "node:crypto";

import * as gscBrandDailyRepo from "#server/repositories/gsc-brand-daily.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as projectBrandRuleRepo from "#server/repositories/project-brand-rule.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { enqueueBrandRollup } from "#server/services/gsc/brand-rollup-enqueue";
import { getBrandTerms } from "#server/services/projects/brand-terms";
import { requireProjectAccess } from "#server/services/projects/access";
import { subtractDaysIso } from "#server/utils/date-window";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type {
  BrandRuleDto,
  BrandRulePreviewResponse,
  BrandRulesResponse,
  BrandSplitPoint,
  BrandSplitResponse,
} from "~~/shared/types/gsc-brand";
import {
  BRAND_RULE_EFFECTS,
  BRAND_RULE_MODES,
  MAX_BRAND_RULES,
  MAX_BRAND_TERM_LENGTH,
  canonicalBrandSpec,
  isBrandSpecEmpty,
  normalizeBrandTerm,
  type BrandMatchSpec,
  type BrandRule,
} from "~~/shared/utils/brand-match";
import type { GscBrandFilter } from "~~/shared/utils/gsc-filter-support";

import type { BrandScope } from "#server/repositories/gsc-daily-query.repo";

/** Preview window and list length of the rule editor. */
const PREVIEW_DAYS = 28;
const PREVIEW_LIMIT = 50;

export type LoadedBrandSpec = {
  /** Context terms plus the project's extra rules, canonical. */
  spec: BrandMatchSpec;
  /** Names exactly these terms and rules; stamped on every rollup row. */
  rulesHash: string;
  /** At least one term or `brand` rule exists. */
  hasBrandTerms: boolean;
};

export function computeBrandRulesHash(spec: BrandMatchSpec): string {
  return createHash("sha256")
    .update(JSON.stringify(spec))
    .digest("hex")
    .slice(0, 32);
}

function specFrom(
  terms: readonly string[],
  rules: readonly BrandRule[],
): LoadedBrandSpec {
  const spec = canonicalBrandSpec({ terms, rules });
  return {
    spec,
    rulesHash: computeBrandRulesHash(spec),
    hasBrandTerms: !isBrandSpecEmpty(spec),
  };
}

/** The saved terms and rules of a project. No access check (id in hand). */
export async function loadBrandSpec(
  projectId: number,
): Promise<LoadedBrandSpec> {
  const [terms, ruleRows] = await Promise.all([
    getBrandTerms(projectId),
    projectBrandRuleRepo.listByProjectId(projectId),
  ]);

  return specFrom(
    terms,
    ruleRows.map((row) => ({
      effect: row.effect,
      mode: row.mode,
      term: row.normalizedTerm,
    })),
  );
}

/**
 * The scope the query-level lists filter with, or `undefined` for `all`.
 * Without any brand term the brand side matches nothing and the non-brand side
 * everything, so a stale URL parameter never errors.
 */
export async function resolveBrandScope(
  projectId: number,
  brand: GscBrandFilter | undefined,
): Promise<BrandScope | undefined> {
  if (!brand || brand === "all") return undefined;
  const { spec } = await loadBrandSpec(projectId);
  return { spec, segment: brand === "branded" ? "brand" : "non_brand" };
}

function toResponse(
  terms: string[],
  rules: BrandRuleDto[],
  hasBrandTerms: boolean,
): BrandRulesResponse {
  return { terms, rules, hasBrandTerms };
}

export async function getBrandRules(
  actor: Actor,
  projectCuid: string,
): Promise<BrandRulesResponse> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const [terms, ruleRows, loaded] = await Promise.all([
    getBrandTerms(project.id),
    projectBrandRuleRepo.listByProjectId(project.id),
    loadBrandSpec(project.id),
  ]);

  return toResponse(
    terms,
    ruleRows.map((row) => ({
      effect: row.effect,
      mode: row.mode,
      term: row.term,
    })),
    loaded.hasBrandTerms,
  );
}

type NormalizedRule = projectBrandRuleRepo.BrandRuleRow;

/** Rules with the same effect, mode and normalised term are one rule. */
const ruleKey = (rule: {
  effect: string;
  mode: string;
  normalizedTerm: string;
}) => `${rule.effect}\u0000${rule.mode}\u0000${rule.normalizedTerm}`;

/**
 * Validates a draft list and returns it normalised and de-duplicated (same
 * effect, mode and normalised term count once; the first spelling is kept).
 * Throws `ServiceError(400)` naming the limit that was hit.
 */
export function normalizeBrandRuleDrafts(
  drafts: readonly BrandRuleDto[],
): NormalizedRule[] {
  const seen = new Set<string>();
  const rows: NormalizedRule[] = [];

  drafts.forEach((draft, index) => {
    if (!BRAND_RULE_EFFECTS.includes(draft.effect)) {
      throw new ServiceError(400, `Rule ${index + 1}: unknown effect`);
    }
    if (!BRAND_RULE_MODES.includes(draft.mode)) {
      throw new ServiceError(400, `Rule ${index + 1}: unknown mode`);
    }
    const term = draft.term.trim();
    if (term.length > MAX_BRAND_TERM_LENGTH) {
      throw new ServiceError(
        400,
        `Rule ${index + 1}: a term has at most ${MAX_BRAND_TERM_LENGTH} characters`,
      );
    }
    const normalizedTerm = normalizeBrandTerm(term);
    if (normalizedTerm.length === 0) {
      throw new ServiceError(400, `Rule ${index + 1}: the term is empty`);
    }
    const key = ruleKey({ ...draft, normalizedTerm });
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({
      effect: draft.effect,
      mode: draft.mode,
      term,
      normalizedTerm,
    });
  });

  if (rows.length > MAX_BRAND_RULES) {
    throw new ServiceError(
      400,
      `A project has at most ${MAX_BRAND_RULES} brand rules`,
    );
  }

  return rows;
}

/**
 * Replaces the whole rule list. Nothing is fetched from Google: the rules are
 * applied to the stored rows, and the chart rollup is rebuilt in the
 * background for the new rules.
 */
export async function putBrandRules(
  actor: Actor,
  projectCuid: string,
  drafts: readonly BrandRuleDto[],
): Promise<BrandRulesResponse> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const rows = normalizeBrandRuleDrafts(drafts);

  await projectBrandRuleRepo.replaceForProject(project.id, rows);

  const properties = await gscPropertyRepo.findByProjectIds([project.id]);
  for (const property of properties) {
    await enqueueBrandRollup({
      projectId: project.id,
      projectGscPropertyId: property.id,
      triggeredBy: "brand-rules",
      full: true,
    });
  }

  return getBrandRules(actor, projectCuid);
}

/**
 * What a draft list would match: the matched queries with the most clicks in
 * the last 28 days, how many queries match, and their share of all
 * query-level clicks. The brand terms of the project count as saved; only the
 * extra rules come from the draft.
 */
export async function previewBrandRules(
  actor: Actor,
  projectCuid: string,
  drafts: readonly BrandRuleDto[],
  today: Date = new Date(),
): Promise<BrandRulePreviewResponse> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const rows = normalizeBrandRuleDrafts(drafts);
  const terms = await getBrandTerms(project.id);
  const { spec } = specFrom(
    terms,
    rows.map((row) => ({
      effect: row.effect,
      mode: row.mode,
      term: row.normalizedTerm,
    })),
  );

  const endDate = today.toISOString().slice(0, 10);
  const window = {
    startDate: subtractDaysIso(endDate, PREVIEW_DAYS - 1),
    endDate,
  };

  const properties = await gscPropertyRepo.findByProjectIds([project.id]);
  const propertyIds = properties.map((property) => property.id);
  const result = await gscDailyQueryRepo.previewBrandMatches(
    propertyIds,
    window.startDate,
    window.endDate,
    spec,
    PREVIEW_LIMIT,
  );
  const counts = await gscDailyQueryRepo.countBrandRuleMatches(
    propertyIds,
    window.startDate,
    window.endDate,
    rows.map((row) => ({
      effect: row.effect,
      mode: row.mode,
      term: row.normalizedTerm,
    })),
  );
  const countByRule = new Map(
    rows.map((row, index) => [ruleKey(row), counts[index] ?? 0]),
  );

  return {
    queries: result.queries,
    matchedQueries: result.matchedQueries,
    matchedShare:
      result.totalClicks > 0 ? result.matchedClicks / result.totalClicks : null,
    ruleMatches: drafts.map(
      (draft) =>
        countByRule.get(
          ruleKey({
            ...draft,
            normalizedTerm: normalizeBrandTerm(draft.term.trim()),
          }),
        ) ?? 0,
    ),
    window,
  };
}

const emptySegment = { clicks: 0, impressions: 0, position: null };

/**
 * Brand and non-brand per day for the clicks chart, from the rollup. While the
 * rollup is being rebuilt (or not built yet) the response says so and carries
 * the unsplit series instead. The property total comes from `gsc_daily`; it is
 * shown next to the split and is never computed by subtracting levels, because
 * queries Google does not report are in neither segment.
 */
export async function getBrandSplit(
  actor: Actor,
  projectCuid: string,
  filters: Pick<
    ProjectPerformanceRequestFilters,
    "country" | "startDate" | "endDate"
  >,
): Promise<BrandSplitResponse> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const properties = await gscPropertyRepo.findByProjectIds([project.id]);
  const property = properties[0];

  if (!property) {
    return {
      status: "not_connected",
      series: [],
      unsplit: [],
      totals: { brandClicks: 0, nonBrandClicks: 0, propertyClicks: 0 },
      hiddenQueriesNote: false,
    };
  }

  const loaded = await loadBrandSpec(project.id);
  const unsplit = await gscBrandDailyRepo.listUnsplitDaily(
    property.id,
    filters.country,
    filters.startDate,
    filters.endDate,
  );
  const propertyClicks = unsplit.reduce((sum, row) => sum + row.clicks, 0);

  if (!loaded.hasBrandTerms) {
    return {
      status: "no_terms",
      series: [],
      unsplit,
      totals: { brandClicks: 0, nonBrandClicks: 0, propertyClicks },
      hiddenQueriesNote: false,
    };
  }

  const state = await gscBrandDailyRepo.findRollupState(property.id);
  if (
    !state ||
    state.status !== "ready" ||
    state.rulesHash !== loaded.rulesHash
  ) {
    // Covers a property synced before the rollup existed. The queue drops the
    // request while a full rebuild already waits.
    await enqueueBrandRollup({
      projectId: project.id,
      projectGscPropertyId: property.id,
      triggeredBy: "brand-split-read",
      full: true,
    });
    return {
      status: "rebuilding",
      series: [],
      unsplit,
      totals: { brandClicks: 0, nonBrandClicks: 0, propertyClicks },
      hiddenQueriesNote: false,
    };
  }

  const rows = await gscBrandDailyRepo.listBrandDaily(
    property.id,
    filters.country,
    filters.startDate,
    filters.endDate,
    loaded.rulesHash,
  );

  const byDate = new Map<string, BrandSplitPoint>();
  let brandClicks = 0;
  let nonBrandClicks = 0;
  for (const row of rows) {
    const point = byDate.get(row.date) ?? {
      date: row.date,
      brand: { ...emptySegment },
      nonBrand: { ...emptySegment },
    };
    const segment = {
      clicks: row.clicks,
      impressions: row.impressions,
      position:
        row.impressions > 0 ? row.positionWeight / row.impressions : null,
    };
    if (row.segment === "brand") {
      point.brand = segment;
      brandClicks += row.clicks;
    } else {
      point.nonBrand = segment;
      nonBrandClicks += row.clicks;
    }
    byDate.set(row.date, point);
  }

  if (rows.length === 0) {
    return {
      status: "no_data",
      series: [],
      unsplit,
      totals: { brandClicks: 0, nonBrandClicks: 0, propertyClicks },
      hiddenQueriesNote: false,
    };
  }

  return {
    status: "ready",
    series: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
    unsplit,
    totals: { brandClicks, nonBrandClicks, propertyClicks },
    hiddenQueriesNote: true,
  };
}
