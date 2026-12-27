import * as auditFindingRepo from "#server/repositories/audit-finding.repo";
import * as auditLinkRepo from "#server/repositories/audit-link.repo";
import * as auditPageRepo from "#server/repositories/audit-page.repo";
import * as auditRunRepo from "#server/repositories/audit-run.repo";
import * as auditScheduleRepo from "#server/repositories/audit-schedule.repo";
import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as queryInsightsRepo from "#server/repositories/query-insights.repo";
import * as cardRepo from "#server/repositories/recommendation-card.repo";
import * as ruleRepo from "#server/repositories/recommendation-rule.repo";
import * as runRepo from "#server/repositories/recommendation-run.repo";
import * as stepRepo from "#server/repositories/recommendation-step.repo";
import { loadRankStates } from "./rank-states";
import { openCriticalFindings } from "#server/services/audit/results";
import { asSystem } from "#server/services/context";
import {
  getClsStatus,
  getInpStatus,
  getLcpStatus,
  type CwvStatus,
} from "#server/services/cwv/report";
import { ServiceError } from "#server/services/errors";
import { findProjectByIdAsSystem } from "#server/services/projects/access";
import { projectDomain } from "#server/services/serp/constants";
import { serpDepthOfProject } from "#server/services/serp/depth";
import { subtractDaysIso } from "#server/utils/date-window";
import type {
  RecommendationCwvMetric,
  RecommendationRuleKey,
  RecommendationRuleUrl,
  RecommendationSignals,
} from "~~/shared/types/recommendations";
import { expectedCtr } from "~~/shared/utils/ctr-curve";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  STRIKING_DISTANCE_MAX_POSITION,
  STRIKING_DISTANCE_MIN_IMPRESSIONS,
  STRIKING_DISTANCE_MIN_POSITION,
} from "~~/shared/utils/striking-distance";

import {
  ctrPercent,
  groupCandidates,
  positionChange,
  type CandidatePage,
} from "./candidates";
import { measureEffects, type MeasuredEffect } from "./effect";
import {
  planCards,
  type JudgedStep,
  type PlanEntry,
  type StepWrite,
  type StoredStep,
} from "./plan";
import { evaluateRules, type RuleFacts } from "./rules";
import { queryTokens, STEP_DEFINITIONS } from "./steps";
import {
  EFFECT_HORIZON_DAYS,
  MAX_OPEN_CARDS,
  MIN_INBOUND_LINKS,
  QUERIES_PER_CARD,
  WINDOW_DAYS,
  type AuditStepFacts,
  type StepFacts,
} from "./types";

/** Cards that gained clicks in the snippet kind need 50 impressions. */
const SNIPPET_MIN_IMPRESSIONS = 50;
const SNIPPET_MAX_POSITION = 10;
const LOOKUP_DAYS = 90;
/** Done cards measured per run. */
const DONE_CARDS_MEASURED = 30;

const QUERY_STEPS: ReadonlySet<string> = new Set([
  "track-top-query",
  "query-in-title",
]);

const STEP_CHECK_IDS = [
  "title-too-long",
  "missing-meta-description",
  "meta-description-too-short",
  "thin-content",
  "images-missing-alt",
];

const metric = (
  value: number | null,
  status: (value: number) => CwvStatus,
): RecommendationCwvMetric =>
  value === null || value === undefined
    ? null
    : { value, status: status(value) };

export type ComputeSummary = {
  projectId: number;
  hasWindow: boolean;
  fixRules: number;
  tidyRules: number;
  openCards: number;
  inserted: number;
  doneCards: number;
  deleted: number;
};

type CardCandidate = {
  page: CandidatePage;
  pageId: number | null;
  pageCuid: string | null;
  signals: RecommendationSignals;
};

/**
 * Recomputes "Maßnahmen" for one project: the fix and tidy rows, the open
 * cards with their steps, and the effect of the cards that are done.
 *
 * The number of statements does not depend on how many pages or queries the
 * project has: every lookup is one set-based query for the whole candidate
 * set (at most `MAX_OPEN_CARDS` pages), and the writes are bulk statements in
 * one transaction.
 */
export async function computeProjectRecommendations(
  projectId: number,
  now: Date = new Date(),
): Promise<ComputeSummary> {
  const project = await findProjectByIdAsSystem(
    asSystem("recommendations"),
    projectId,
  );
  if (!project) throw new ServiceError(404, "Project not found");

  const today = now.toISOString().slice(0, 10);
  const domain = projectDomain(project.rootUrl ?? "");

  const properties = await gscPropertyRepo.findByProjectIds([projectId]);
  const propertyIds = properties.map((property) => property.id);
  const dataThrough =
    propertyIds.length > 0
      ? await gscDailyRepo.latestDateInRange(
          propertyIds,
          subtractDaysIso(today, LOOKUP_DAYS),
          today,
        )
      : null;
  const window = dataThrough
    ? {
        startDate: subtractDaysIso(dataThrough, WINDOW_DAYS - 1),
        endDate: dataThrough,
      }
    : null;
  const previous = window
    ? {
        startDate: subtractDaysIso(window.startDate, WINDOW_DAYS),
        endDate: subtractDaysIso(window.startDate, 1),
      }
    : null;

  const bucketCtrs = window
    ? await queryInsightsRepo.ctrBucketAverages(
        propertyIds,
        window.startDate,
        window.endDate,
      )
    : { top3: null, top4to10: null };

  // The open cards come first: their pages stay candidates beyond the cap.
  const existingOpen = await cardRepo.listOpen(projectId);

  // First round: split across 3 hypertable-safe waves (<= 2 concurrent
  // hypertable scans and <= 4 concurrent pool checkouts per wave):
  // - Wave 1a: gsc_daily_query_page + serp_rankings/serp_own_positions (+ 2 standard)
  // - Wave 1b: gsc_daily_page (allRuleFacts) + sitemap_url_membership_events (+ 2 standard)
  // - Wave 1c: gsc_daily_query (+ 2 standard)
  const [candidateRows, rankStates, auditCritical, auditRun] =
    await Promise.all([
      window
        ? gscDailyQueryRepo.recommendationCandidates(
            propertyIds,
            window.startDate,
            window.endDate,
            {
              pageLimit: MAX_OPEN_CARDS,
              keepPageUrls: existingOpen.map((card) => card.pageUrl),
              queriesPerPage: QUERIES_PER_CARD,
              reachMinPosition: STRIKING_DISTANCE_MIN_POSITION,
              reachMaxPosition: STRIKING_DISTANCE_MAX_POSITION,
              reachMinImpressions: STRIKING_DISTANCE_MIN_IMPRESSIONS,
              reachTargetCtr: expectedCtr(STRIKING_DISTANCE_MIN_POSITION),
              snippetMaxPosition: SNIPPET_MAX_POSITION,
              snippetMinImpressions: SNIPPET_MIN_IMPRESSIONS,
              bucketCtrTop3: bucketCtrs.top3,
              bucketCtrTop4to10: bucketCtrs.top4to10,
            },
          )
        : Promise.resolve([]),
      loadRankStates(projectId, domain, now),
      openCriticalFindings(projectId),
      auditRunRepo.findLatestCompleted(projectId),
    ]);

  const [pageRuleFacts, notInSitemap, auditSchedule, queriesWithoutTarget] =
    await Promise.all([
      pageRepo.allRuleFacts(projectId, propertyIds, window),
      pageRepo.countNotInAnySitemap(projectId),
      auditScheduleRepo.findByProject(projectId),
      keywordQueryRepo.countWithoutTarget(projectId),
    ]);

  const [topQueries, existingDone, measurementDepth] = await Promise.all([
    window
      ? gscDailyQueryRepo.topQueriesByClicks(
          propertyIds,
          window.startDate,
          window.endDate,
          10,
        )
      : Promise.resolve([]),
    cardRepo.listDoneSince(
      projectId,
      subtractDaysIso(today, EFFECT_HORIZON_DAYS),
      DONE_CARDS_MEASURED,
    ),
    serpDepthOfProject(projectId),
  ]);

  const httpErrors = pageRuleFacts["http-errors"];
  const noindexWithTraffic = pageRuleFacts.noindex;
  const canonicalElsewhere = pageRuleFacts["canonical-elsewhere"];

  const pages = groupCandidates(candidateRows);
  const pageUrls = pages.map((page) => page.pageUrl);
  const topQueryByUrl = new Map(
    pages.map((page) => [page.pageUrl, page.queries[0]?.query ?? null]),
  );
  const candidateQueries = [
    ...new Set(pages.flatMap((page) => page.queries.map((q) => q.query))),
  ];
  const trackedByNormalized = new Map(
    rankStates.map((state) => [
      normalizeProjectKeywordQuery(state.keyword),
      state,
    ]),
  );

  const [auditPages, identities] = await Promise.all([
    auditRun
      ? auditPageRepo.listForRecommendations(auditRun.id, pageUrls)
      : Promise.resolve([]),
    pageRepo.findIdentitiesByUrls(projectId, pageUrls),
  ]);

  // Second round: everything keyed on the candidate set, split across 2
  // hypertable-safe waves (<= 2 concurrent hypertables, <= 4 total):
  // - Wave 2a: gsc_daily_page + gsc_daily_query_page (+ 2 standard)
  // - Wave 2b: cwv_runs (+ 3 standard)
  const [pageTotals, previousPositions, keywordCuids, existingSteps] =
    await Promise.all([
      window
        ? gscDailyPageRepo.windowTotalsByUrls(
            propertyIds,
            window.startDate,
            window.endDate,
            pageUrls,
          )
        : Promise.resolve([]),
      previous
        ? gscDailyQueryRepo.queryPagePositions(
            propertyIds,
            previous.startDate,
            previous.endDate,
            pageUrls,
            candidateQueries,
          )
        : Promise.resolve([]),
      keywordQueryRepo.cuidsByNormalizedQueries(
        projectId,
        candidateQueries.map(normalizeProjectKeywordQuery),
      ),
      stepRepo.listByCardIds(existingOpen.map((card) => card.id)),
    ]);

  const [cwvRows, inboundCounts, median, findings] = await Promise.all([
    cwvRunRepo.latestMobileByPageIds(
      projectId,
      identities.map((identity) => identity.id),
      now,
    ),
    auditRun
      ? auditLinkRepo.distinctInboundCounts(
          auditRun.id,
          auditPages.map((page) => page.id),
        )
      : Promise.resolve(new Map<number, number>()),
    auditRun
      ? auditPageRepo.medianDistinctInbound(auditRun.id)
      : Promise.resolve(0),
    auditRun
      ? auditFindingRepo.listByRunUrlsAndChecks(
          auditRun.id,
          pageUrls,
          STEP_CHECK_IDS,
        )
      : Promise.resolve([]),
  ]);

  const identityByUrl = new Map(identities.map((row) => [row.url, row]));
  const totalsByUrl = new Map(pageTotals.map((row) => [row.pageUrl, row]));
  const previousByKey = new Map(
    previousPositions.map((row) => [
      `${row.pageUrl}\u0000${row.query}`,
      row.position,
    ]),
  );
  const cwvByPageId = new Map(cwvRows.map((row) => [row.pageId, row]));
  const auditByUrl = new Map(auditPages.map((row) => [row.url, row]));
  const findingsByUrl = new Map<string, Map<string, Record<string, unknown>>>();
  for (const finding of findings) {
    const byCheck = findingsByUrl.get(finding.url) ?? new Map();
    byCheck.set(finding.checkId, finding.value);
    findingsByUrl.set(finding.url, byCheck);
  }

  // Pages to link from, for the targets that are short of inbound links.
  const linkTargets = pages.flatMap((page) => {
    const audit = auditByUrl.get(page.pageUrl);
    const topQuery = topQueryByUrl.get(page.pageUrl);
    if (!audit || audit.crawlResult !== "fetched" || !topQuery) return [];
    if ((inboundCounts.get(audit.id) ?? 0) >= MIN_INBOUND_LINKS) return [];

    return [{ id: audit.id, tokens: queryTokens(topQuery) }];
  });
  const suggestionRows = auditRun
    ? await auditPageRepo.suggestLinkSources(auditRun.id, linkTargets)
    : [];
  const suggestionsByTarget = new Map<number, string[]>();
  for (const row of suggestionRows) {
    suggestionsByTarget.set(row.targetId, [
      ...(suggestionsByTarget.get(row.targetId) ?? []),
      row.url,
    ]);
  }

  const runDate = auditRun?.finishedAt
    ? auditRun.finishedAt.toISOString().slice(0, 10)
    : null;
  const nextAuditDate =
    auditSchedule?.enabled && auditSchedule.nextRunAt
      ? auditSchedule.nextRunAt.toISOString().slice(0, 10)
      : null;

  // What the open cards stored, for the lifecycle and for the judgements.
  const stepsByCard = new Map<number, StoredStep[]>();
  for (const row of existingSteps) {
    const list = stepsByCard.get(row.cardId) ?? [];
    list.push({
      key: row.stepKey as StoredStep["key"],
      source: row.source as StoredStep["source"],
      status: row.status,
      params: row.params,
      suggestions: row.suggestions,
      nextCheck: (row.nextCheck as StoredStep["nextCheck"]) ?? null,
      doneAt: row.doneAt,
      firstSeenDate: row.firstSeenAt.toISOString().slice(0, 10),
    });
    stepsByCard.set(row.cardId, list);
  }
  const cardIdByUrl = new Map(
    existingOpen.map((card) => [card.pageUrl, card.id]),
  );

  /** The query a stored step judged; it keeps being judged while it exists. */
  const storedQuery = (pageUrl: string, key: StoredStep["key"]) => {
    const id = cardIdByUrl.get(pageUrl);
    const params = (id === undefined ? [] : (stepsByCard.get(id) ?? [])).find(
      (step) => step.key === key,
    )?.params;

    return typeof params?.query === "string" ? params.query : null;
  };

  const candidates = pages.map(
    (
      page,
    ): {
      pageUrl: string;
      candidate: CardCandidate;
      judged: JudgedStep[];
    } => {
      const identity = identityByUrl.get(page.pageUrl);
      const totals = totalsByUrl.get(page.pageUrl);
      const topQuery = page.queries[0]?.query ?? null;

      const gsc: RecommendationSignals["gsc"] = {
        queries: page.queries.map((query) => ({
          ...query,
          keywordQueryId:
            keywordCuids.get(normalizeProjectKeywordQuery(query.query)) ?? null,
          change: positionChange(
            previousByKey.get(`${page.pageUrl}\u0000${query.query}`),
            query.position,
          ),
        })),
        clicks: totals?.clicks ?? 0,
        impressions: totals?.impressions ?? 0,
        ctr: ctrPercent(totals?.clicks ?? 0, totals?.impressions ?? 0),
      };

      const serpFor = (
        query: string | null,
      ): RecommendationSignals["serp"] | null => {
        if (!query) return null;
        const state = trackedByNormalized.get(
          normalizeProjectKeywordQuery(query),
        );

        return state
          ? {
              status: "tracked",
              keyword: state.keyword,
              trackedKeywordId: state.cuid,
              rank: state.rank,
              rankUnknown: !state.rankKnown,
              checkedDepth: state.checkedDepth,
              change7d:
                state.rank !== null && state.weekAgoRank !== null
                  ? state.weekAgoRank - state.rank
                  : null,
              aboveCount: state.aboveCount,
              localPack: state.localPack,
              measuredAt: state.measuredAt,
            }
          : { status: "untracked", keyword: query };
      };
      const serp = serpFor(topQuery);

      const auditPage = auditByUrl.get(page.pageUrl);
      const fetched = auditPage?.crawlResult === "fetched";
      let auditSignal: RecommendationSignals["audit"];
      let auditFacts: AuditStepFacts;
      if (!auditRun || !runDate) {
        auditSignal = { status: "none" };
        auditFacts = { status: "none" };
      } else if (!auditPage || !fetched) {
        auditSignal = {
          status: "not_fetched",
          runCuid: auditRun.cuid,
          runDate,
        };
        auditFacts = { status: "not_fetched", runDate };
      } else {
        const inbound = inboundCounts.get(auditPage.id) ?? 0;
        auditSignal = {
          status: "ok",
          runCuid: auditRun.cuid,
          runDate,
          titleLength: auditPage.title ? auditPage.title.length : null,
          inboundLinks: inbound,
          siteMedianInboundLinks: Math.round(median),
          wordCount: auditPage.wordCount,
        };
        const byCheck = findingsByUrl.get(page.pageUrl);
        auditFacts = {
          status: "ok",
          runDate,
          checks: new Set(byCheck?.keys() ?? []),
          values: Object.fromEntries(byCheck ?? []),
          title: auditPage.title,
          titleLength: auditPage.title ? auditPage.title.length : null,
          h1Texts: auditPage.h1Texts ?? [],
          inboundLinks: inbound,
          wordCount: auditPage.wordCount,
          linkSuggestions: suggestionsByTarget.get(auditPage.id) ?? [],
        };
      }

      const cwvRun = identity ? cwvByPageId.get(identity.id) : undefined;
      const cwv: RecommendationSignals["cwv"] = cwvRun
        ? {
            status: "ok",
            measuredAt: cwvRun.capturedAt,
            lcp: metric(cwvRun.lcp, getLcpStatus),
            inp: metric(cwvRun.inp, getInpStatus),
            cls: metric(cwvRun.cls, getClsStatus),
          }
        : { status: "none" };

      const facts: StepFacts = {
        today,
        pageUrl: page.pageUrl,
        topQuery,
        serp,
        audit: auditFacts,
        cwv,
        nextAuditDate,
      };

      return {
        pageUrl: page.pageUrl,
        candidate: {
          page,
          pageId: identity?.id ?? null,
          pageCuid: identity?.cuid ?? null,
          signals: {
            gsc,
            serp: serp ?? { status: "untracked", keyword: "" },
            audit: auditSignal,
            cwv,
          },
        },
        judged: STEP_DEFINITIONS.map((definition) => {
          // These two judge the top query. A card keeps the query it stored,
          // so a change of the top query cannot tick the step.
          const stored = QUERY_STEPS.has(definition.key)
            ? storedQuery(page.pageUrl, definition.key)
            : null;
          const stepFacts =
            stored !== null && stored !== topQuery
              ? { ...facts, topQuery: stored, serp: serpFor(stored) }
              : facts;

          return {
            key: definition.key,
            source: definition.source,
            result: definition.evaluate(stepFacts),
          };
        }),
      };
    },
  );

  // Rules.
  const ruleFacts: RuleFacts = {
    hasClicks: window !== null,
    httpErrors,
    noindexWithTraffic,
    canonicalElsewhere,
    rankStates,
    measurementDepth,
    auditCritical: auditCritical && { ...auditCritical, runDate },
    notInSitemap,
    queriesWithoutTarget,
    untrackedTopQueries: topQueries.filter(
      (row) =>
        !trackedByNormalized.has(normalizeProjectKeywordQuery(row.query)),
    ),
  };
  const rules = evaluateRules(ruleFacts);
  // Read by the same statements as the counts, so list and count agree.
  const urlsByRule: Partial<
    Record<RecommendationRuleKey, RecommendationRuleUrl[]>
  > = {
    "fix-http-errors": httpErrors.urls,
    "fix-noindex-with-traffic": noindexWithTraffic.urls,
    "fix-canonical-elsewhere": canonicalElsewhere.urls,
    "tidy-sitemap-missing": notInSitemap.urls,
  };

  const plan = planCards<CardCandidate>({
    maxOpenCards: MAX_OPEN_CARDS,
    existingOpen: existingOpen.map((card) => ({
      id: card.id,
      pageUrl: card.pageUrl,
      steps: stepsByCard.get(card.id) ?? [],
    })),
    candidates,
  });

  const openById = new Map(existingOpen.map((card) => [card.id, card]));
  const newlyDone = plan.filter(
    (entry): entry is Extract<PlanEntry<CardCandidate>, { kind: "update" }> =>
      entry.kind === "update" && entry.outcome.state === "done",
  );

  // Effect of every done card inside the horizon.
  const effectInputs = [
    ...newlyDone.map((entry) => ({
      id: entry.id,
      pageUrl: entry.pageUrl,
      cutoff: entry.outcome.doneAt ?? today,
      queries: (
        entry.candidate?.signals ??
        (openById.get(entry.id)?.signals as RecommendationSignals)
      ).gsc.queries.map((query) => query.query),
    })),
    ...existingDone
      .filter((card) => card.doneAt !== null)
      .map((card) => ({
        id: card.id,
        pageUrl: card.pageUrl,
        cutoff: card.doneAt!,
        queries: (card.signals as RecommendationSignals).gsc.queries.map(
          (query) => query.query,
        ),
      })),
  ];
  const effects: Map<number, MeasuredEffect> = dataThrough
    ? await measureEffects(propertyIds, dataThrough, effectInputs)
    : new Map();

  // Writes.
  const computedAt = now;
  const windowColumns = {
    windowStart: window?.startDate ?? today,
    windowEnd: window?.endDate ?? today,
  };
  const deleteIds = plan
    .filter((entry) => entry.kind === "delete")
    .map((entry) => entry.id);

  const updateRows: Array<cardRepo.NewRecommendationCard & { id: number }> = [];
  const stepWrites: Array<{ cardId: number; steps: StepWrite[] }> = [];
  const insertEntries: Array<
    Extract<PlanEntry<CardCandidate>, { kind: "insert" }>
  > = [];

  for (const entry of plan) {
    if (entry.kind === "delete") continue;
    if (entry.kind === "insert") {
      insertEntries.push(entry);
      continue;
    }

    const stored = openById.get(entry.id)!;
    updateRows.push({
      ...stored,
      state: entry.outcome.state,
      doneAt: entry.outcome.doneAt,
      effect: effects.get(entry.id) ?? stored.effect,
      ...(entry.candidate
        ? {
            pageId: entry.candidate.pageId,
            pageCuid: entry.candidate.pageCuid,
            possibleClicks: entry.candidate.page.possibleClicks,
            basis: entry.candidate.page.basis,
            signals: entry.candidate.signals,
            ...windowColumns,
            computedAt,
          }
        : {}),
    });
    stepWrites.push({ cardId: entry.id, steps: entry.steps });
  }

  // Done cards from earlier runs: only the effect moves.
  for (const card of existingDone) {
    const effect = effects.get(card.id);
    if (effect) updateRows.push({ ...card, effect });
  }

  const insertedIds = await runRepo.inTransaction(async (tx) => {
    await ruleRepo.replaceForProject(
      tx,
      projectId,
      [...rules.fix, ...rules.tidy].map((rule) => ({
        projectId,
        ruleKey: rule.key,
        section: rule.section,
        source: rule.source,
        count: rule.count,
        clicksAtStake:
          rule.clicksAtStake === null ? null : Math.round(rule.clicksAtStake),
        params: rule.params,
        path: rule.path,
        urls: urlsByRule[rule.key] ?? null,
        computedAt,
      })),
    );

    // Deletes and updates first: a card that goes done frees its page for a
    // new open card in the same run.
    await cardRepo.deleteMany(tx, deleteIds);
    await cardRepo.updateMany(tx, updateRows);

    const inserted = await cardRepo.insertMany(
      tx,
      insertEntries.map((entry) => ({
        projectId,
        pageUrl: entry.pageUrl,
        pageId: entry.candidate.pageId,
        pageCuid: entry.candidate.pageCuid,
        state: "open" as const,
        ...windowColumns,
        possibleClicks: entry.candidate.page.possibleClicks,
        basis: entry.candidate.page.basis,
        signals: entry.candidate.signals,
        firstSeenAt: computedAt,
        doneAt: null,
        effect: null,
        computedAt,
      })),
    );
    const idByUrl = new Map(inserted.map((row) => [row.pageUrl, row.id]));
    for (const entry of insertEntries) {
      const cardId = idByUrl.get(entry.pageUrl);
      if (cardId !== undefined) {
        stepWrites.push({ cardId, steps: entry.steps });
      }
    }

    await stepRepo.upsertMany(
      tx,
      stepWrites.flatMap(({ cardId, steps }) =>
        steps.map((step) => ({
          cardId,
          stepKey: step.key,
          source: step.source,
          status: step.status,
          params: step.params,
          suggestions: step.suggestions,
          nextCheck: step.nextCheck,
          firstSeenAt: computedAt,
          doneAt: step.doneAt,
        })),
      ),
    );

    await runRepo.upsert(tx, {
      projectId,
      computedAt,
      windowStart: window?.startDate ?? null,
      windowEnd: window?.endDate ?? null,
    });

    return inserted.length;
  });

  const openCards = plan.filter(
    (entry) =>
      entry.kind === "insert" ||
      (entry.kind === "update" && entry.outcome.state === "open"),
  ).length;

  return {
    projectId,
    hasWindow: window !== null,
    fixRules: rules.fix.length,
    tidyRules: rules.tidy.length,
    openCards,
    inserted: insertedIds,
    doneCards: newlyDone.length,
    deleted: deleteIds.length,
  };
}
