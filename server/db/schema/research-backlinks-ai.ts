import {
  pgTable,
  text,
  boolean,
  timestamp,
  integer,
  bigint,
  bigserial,
  smallint,
  jsonb,
  uniqueIndex,
  date,
  real,
  doublePrecision,
  index,
  primaryKey,
  numeric,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { idColumns, timestamps } from "./_helpers";
import { user } from "./auth-users";
import { projects } from "./projects-teams";
import { trackedKeywords } from "./serp";
import {
  providerCostEntries,
  providerResponseCache,
  spendReservations,
} from "./provider-spend";
import type { WatchedLink } from "../../../shared/types/domain-metrics";
import type {
  ComparisonLighthouse,
  ComparisonPageReason,
  ComparisonPageRole,
  ComparisonPageStatus,
  ComparisonSerpContext,
  ComparisonSerpPage,
  PageComparisonScore,
  PageComparisonSignals,
  PageComparisonStatus,
} from "../../../shared/types/page-comparison";
import type { SerpKeywordDevice } from "../../../shared/utils/serp-keyword-normalize";

/**
 * What a project keeps of researched keywords (RANKH-49): volume, CPC,
 * competition, difficulty and intent per project, keyword and market. Written
 * only for keywords the project keeps (saved, tracked from research,
 * refreshed); research results themselves live in the provider cache. Read by
 * the saved list (RANKH-50) and the tracked list's difficulty column
 * (RANKH-48). Never shared between projects: one project's paid numbers must
 * not reach another.
 */
export const projectKeywordMetrics = pgTable(
  "project_keyword_metrics",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    normalizedKeyword: text("normalized_keyword").notNull(),
    // A country, region or city. Volume, CPC and competition are local to it.
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    volume: integer("volume"),
    cpc: real("cpc"),
    competition: real("competition"),
    difficulty: smallint("difficulty"),
    intent: text("intent"),
    intentSource: text("intent_source"), // provider
    monthlySearches: jsonb("monthly_searches"), // [{ year, month, searchVolume }]
    // Where difficulty and intent come from when location_code is a city.
    nationalLocationCode: integer("national_location_code"),
    clickstream: boolean("clickstream").notNull().default(false),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    pk: primaryKey({
      name: "project_keyword_metrics_pk",
      columns: [
        table.projectId,
        table.normalizedKeyword,
        table.locationCode,
        table.languageCode,
      ],
    }),
  }),
);

/**
 * History of paid research searches of a project (RANKH-49, shared with the
 * later research tasks through `kind`). The newest 20 per project and kind are
 * kept; repeating a search updates its row.
 */
export const researchSearches = pgTable(
  "research_searches",
  {
    ...idColumns("research_searches"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    kind: text("kind").notNull(), // keyword_ideas | domain | ...
    params: jsonb("params").notNull(),
    paramsHash: text("params_hash").notNull(),
    // What the list shows, for example "example.com/blog/ · Ordner · Germany".
    label: text("label").notNull().default(""),
    resultRows: integer("result_rows").notNull().default(0),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastRunAt: timestamp("last_run_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    paramsUnique: uniqueIndex(
      "research_searches_project_kind_params_unique",
    ).on(table.projectId, table.kind, table.paramsHash),
    recentIdx: index("research_searches_project_kind_run_idx").on(
      table.projectId,
      table.kind,
      table.lastRunAt.desc(),
    ),
  }),
);

/**
 * The stored provider answers a research search uses (RANKH-49b). An expired
 * answer is kept while a row here refers to it; removing the search drops its
 * rows and the daily maintenance then drops the answer.
 */
export const researchSearchAnswers = pgTable(
  "research_search_answers",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    searchId: integer("search_id")
      .notNull()
      .references(() => researchSearches.id, { onDelete: "cascade" }),
    cacheId: bigint("cache_id", { mode: "number" })
      .notNull()
      .references(() => providerResponseCache.id, { onDelete: "cascade" }),
    linkedAt: timestamp("linked_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    searchCacheUnique: uniqueIndex(
      "research_search_answers_search_cache_unique",
    ).on(table.searchId, table.cacheId),
    cacheIdx: index("research_search_answers_cache_idx").on(table.cacheId),
  }),
);

/**
 * The one tag set of a project (RANKH-47), shared by tracked and saved
 * keywords. `normalized_name` (trimmed, lower case) keeps "Brand" and "brand"
 * apart no more. Renaming or recolouring keeps every link.
 */
export const keywordTags = pgTable(
  "keyword_tags",
  {
    ...idColumns("keyword_tags"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    normalizedName: text("normalized_name").notNull(),
    // 1 to 8, mapped to design tokens in one place.
    color: smallint("color").notNull().default(1),
    ...timestamps,
  },
  (table) => ({
    projectNameUnique: uniqueIndex("keyword_tags_project_name_unique").on(
      table.projectId,
      table.normalizedName,
    ),
  }),
);

/**
 * A keyword the project keeps without tracking it (RANKH-50). Metrics are not
 * copied onto the row: the list joins `project_keyword_metrics` by project,
 * keyword and market. The same keyword in two markets is two rows.
 */
export const savedKeywords = pgTable(
  "saved_keywords",
  {
    ...idColumns("saved_keywords"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    // As entered, trimmed.
    keyword: text("keyword").notNull(),
    normalizedKeyword: text("normalized_keyword").notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    source: text("source").notNull(), // research | import | manual | domain
    createdByUserId: text("created_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (table) => ({
    marketUnique: uniqueIndex(
      "saved_keywords_project_keyword_market_unique",
    ).on(
      table.projectId,
      table.normalizedKeyword,
      table.locationCode,
      table.languageCode,
    ),
    recentIdx: index("saved_keywords_project_created_idx").on(
      table.projectId,
      table.createdAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
  }),
);

export const savedKeywordTags = pgTable(
  "saved_keyword_tags",
  {
    savedKeywordId: bigint("saved_keyword_id", { mode: "number" })
      .notNull()
      .references(() => savedKeywords.id, { onDelete: "cascade" }),
    tagId: bigint("tag_id", { mode: "number" })
      .notNull()
      .references(() => keywordTags.id, { onDelete: "cascade" }),
  },
  (table) => ({
    pk: primaryKey({
      name: "saved_keyword_tags_pk",
      columns: [table.savedKeywordId, table.tagId],
    }),
    tagIdx: index("saved_keyword_tags_tag_idx").on(table.tagId),
  }),
);

/** One batch of a metric refresh: a market and up to 700 keywords. */
export type KeywordMetricsRefreshBatch = {
  locationCode: number;
  languageCode: string;
  nationalLocationCode: number;
  coverage: "full" | "basic";
  isLocal: boolean;
  keywords: string[];
};

/**
 * A metric refresh of saved or tracked keywords (RANKH-50). The plan is stored
 * with the run, so a job that is delivered again continues where it stopped
 * and never sends a batch twice: `in_flight_batch` names the batch whose
 * provider call may already have been billed.
 */
export const keywordMetricsRefreshes = pgTable(
  "keyword_metrics_refreshes",
  {
    ...idColumns("keyword_metrics_refreshes"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    createdByUserId: text("created_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    target: text("target").notNull(), // saved | tracked
    status: text("status").notNull().default("queued"), // queued | running | completed | failed
    // The ceiling the caller agreed to; null = none.
    maxCostUsd: doublePrecision("max_cost_usd"),
    batches: jsonb("batches").$type<KeywordMetricsRefreshBatch[]>().notNull(),
    total: integer("total").notNull().default(0),
    done: integer("done").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    skippedFresh: integer("skipped_fresh").notNull().default(0),
    costUsd: doublePrecision("cost_usd").notNull().default(0),
    nextBatch: integer("next_batch").notNull().default(0),
    inFlightBatch: integer("in_flight_batch"),
    // Which delivery of the job owns the run; an older one stops.
    workerToken: text("worker_token"),
    errorCode: text("error_code"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => ({
    openPerProject: uniqueIndex(
      "keyword_metrics_refreshes_one_open_per_project",
    )
      .on(table.projectId)
      .where(sql`${table.status} in ('queued', 'running')`),
    projectIdx: index("keyword_metrics_refreshes_project_idx").on(
      table.projectId,
      table.id,
    ),
  }),
);

/**
 * An on-demand result page preview of a keyword the project may not track
 * (RANKH-51). Its own object: no `serp_keywords` row, no `serp_task_log` row,
 * nothing in `serp_rankings` or `serp_measurements`. The stored row is also the
 * 12-hour cache of the same request.
 *
 * At most one `pending` preview per project and request key; the partial unique
 * index makes two parallel requests post once.
 */
export const serpPreviews = pgTable(
  "serp_previews",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    cuid: text("cuid")
      .notNull()
      .unique("serp_previews_cuid_unique")
      .$defaultFn(() => createId()),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    requestedByUserId: text("requested_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    source: text("source").$type<"ui" | "mcp">().notNull(),
    keyword: text("keyword").notNull(),
    normalizedKeyword: text("normalized_keyword").notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    device: text("device").$type<"desktop" | "mobile">().notNull(),
    /** 10 or 100. */
    depth: integer("depth").notNull(),
    readsRequested: integer("reads_requested").notNull(),
    readsOk: integer("reads_ok").notNull().default(0),
    readsFailed: integer("reads_failed").notNull().default(0),
    state: text("state")
      .$type<"pending" | "done" | "partial" | "failed">()
      .notNull()
      .default("pending"),
    /** The fused rows, the features and feature items of the first usable read. Set when the preview closes. */
    result: jsonb("result"),
    expectedUsd: numeric("expected_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    }).notNull(),
    /** What the posted reads cost, as the provider reported it. Instance data: never shown to an owner. */
    costUsd: numeric("cost_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    })
      .notNull()
      .default(0),
    /** What the project was charged for the posted reads: the figure an owner may see. */
    chargedUsd: numeric("charged_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    })
      .notNull()
      .default(0),
    /** Why a failed preview failed without a result (`not_posted`, `start_failed`, `no_reads`); null otherwise. */
    failureReason: text("failure_reason"),
    spendReservationId: bigint("spend_reservation_id", {
      mode: "number",
    }).references(() => spendReservations.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    /** Completion plus the feature's cache lifetime. Null while pending. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (table) => ({
    pendingKeyUnique: uniqueIndex("serp_previews_pending_key_unique")
      .on(
        table.projectId,
        table.normalizedKeyword,
        table.locationCode,
        table.languageCode,
        table.device,
        table.depth,
      )
      .where(sql`${table.state} = 'pending'`),
    projectCreatedIdx: index("serp_previews_project_created_idx").on(
      table.projectId,
      sql`${table.createdAt} DESC`,
    ),
    createdIdx: index("serp_previews_created_idx").on(table.createdAt),
    reservationIdx: index("serp_previews_spend_reservation_idx").on(
      table.spendReservationId,
    ),
  }),
);

/**
 * One provider task of a preview. `provider_task_id` is null for a slot the
 * provider accepted without an id (recorded as `failed`).
 */
export const serpPreviewReads = pgTable(
  "serp_preview_reads",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    previewId: bigint("preview_id", { mode: "number" })
      .notNull()
      .references(() => serpPreviews.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    providerTaskId: text("provider_task_id"),
    state: text("state")
      .$type<"posted" | "ok" | "partial" | "empty" | "failed" | "abandoned">()
      .notNull()
      .default("posted"),
    items: jsonb("items"),
    features: jsonb("features"),
    featureItems: jsonb("feature_items"),
    depthFetched: integer("depth_fetched"),
    /** The provider's own status code when it refused this task; null otherwise. */
    statusCode: integer("status_code"),
    costUsd: numeric("cost_usd", {
      precision: 14,
      scale: 8,
      mode: "number",
    })
      .notNull()
      .default(0),
    postedAt: timestamp("posted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }),
  },
  (table) => ({
    providerTaskUnique: uniqueIndex(
      "serp_preview_reads_provider_task_unique",
    ).on(table.providerTaskId),
    previewSeqUnique: uniqueIndex("serp_preview_reads_preview_seq_unique").on(
      table.previewId,
      table.seq,
    ),
    postedIdx: index("serp_preview_reads_posted_idx")
      .on(table.postedAt)
      .where(sql`${table.state} = 'posted'`),
  }),
);

/**
 * One row per project and UTC day with the backlink figures of the project's
 * own domain (RANKH-54). `scheduled` and `manual` rows are measured for all
 * links (the spam switch off) and the scope `subdomains`, so the archive does
 * not depend on a display setting; a `provider_history` row is the provider's
 * monthly point on the provider's own date, and the provider does not say
 * whether it includes subdomains. Plain table: at most one row a day, kept for
 * good (no retention).
 */
export const backlinkSnapshots = pgTable(
  "backlink_snapshots",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    // scheduled | manual | provider_history
    source: text("source").notNull(),
    backlinks: bigint("backlinks", { mode: "number" }),
    referringDomains: bigint("referring_domains", { mode: "number" }),
    referringPages: bigint("referring_pages", { mode: "number" }),
    rank: integer("rank"),
    backlinksSpamScore: integer("backlinks_spam_score"),
    targetSpamScore: integer("target_spam_score"),
    brokenBacklinks: bigint("broken_backlinks", { mode: "number" }),
    brokenPages: bigint("broken_pages", { mode: "number" }),
    newBacklinks: bigint("new_backlinks", { mode: "number" }),
    lostBacklinks: bigint("lost_backlinks", { mode: "number" }),
    newReferringDomains: bigint("new_referring_domains", { mode: "number" }),
    lostReferringDomains: bigint("lost_referring_domains", { mode: "number" }),
    ledgerEntryId: bigint("ledger_entry_id", { mode: "number" }).references(
      () => providerCostEntries.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    projectDayUnique: uniqueIndex("backlink_snapshots_project_day_unique").on(
      table.projectId,
      table.day,
    ),
  }),
);

/**
 * One row per project and UTC day for the archive cron (RANKH-54). Inserted
 * before the paid request is sent, so a retry of the same job, a stalled job
 * that runs again or a second cron run finds it and sends nothing: the
 * request may have been billed even when its job did not finish. A run that
 * is known to have cost nothing (a skip, a refused request) ends in a
 * `skipped_*` state that the next run of the day may replace. The states
 * `started`, `done` and `failed` count as a paid attempt: the due rule waits
 * a full interval after them.
 */
export const backlinkArchiveRuns = pgTable(
  "backlink_archive_runs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    // started | done | failed | skipped_disabled | skipped_spend | skipped_not_activated | skipped_provider
    state: text("state").notNull(),
    // A public reason code of the outcome, for example `spend_limit_reached`.
    code: text("code"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    projectDayUnique: uniqueIndex(
      "backlink_archive_runs_project_day_unique",
    ).on(table.projectId, table.day),
  }),
);

/**
 * One reading of one domain: the own one, or a competitor's (RANKH-88, 89).
 * `source` `watch` rows are the history of the own domain; a day has at most
 * one, which is what keeps the cron from paying twice.
 */
export const domainMetrics = pgTable(
  "domain_metrics",
  {
    ...idColumns("domain_metrics"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    day: date("day").notNull(),
    source: text("source", { enum: ["compare", "watch"] }).notNull(),
    /** `started` claims the day before anything is paid for. */
    state: text("state", { enum: ["started", "done", "failed"] }).notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    estimatedTraffic: integer("estimated_traffic"),
    organicKeywords: integer("organic_keywords"),
    rank: integer("rank"),
    referringDomains: integer("referring_domains"),
    backlinks: bigint("backlinks", { mode: "number" }),
    spamScore: integer("spam_score"),
    lostLinks: jsonb("lost_links").$type<WatchedLink[]>(),
    spamLinks: jsonb("spam_links").$type<WatchedLink[]>(),
    fetchedAt: timestamp("fetched_at").notNull().defaultNow(),
  },
  (table) => ({
    readingUnique: uniqueIndex("domain_metrics_reading_unique").on(
      table.projectId,
      table.domain,
      table.day,
      table.source,
    ),
  }),
);

/** The projects whose own domain is read on a schedule; absent means off. */
export const domainWatches = pgTable("domain_watches", {
  projectId: integer("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  interval: text("interval", { enum: ["off", "weekly", "monthly"] }).notNull(),
  ...timestamps,
});

/* ── KI-Sichtbarkeit (RANKH-110, ADR-015) ─────────────────────────────── */

export const aiVisibilitySettings = pgTable("ai_visibility_settings", {
  projectId: integer("project_id")
    .primaryKey()
    .references(() => projects.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  locationCode: integer("location_code").notNull(),
  languageCode: text("language_code").notNull(),
  brandName: text("brand_name").notNull(),
  brandVariants: text("brand_variants").array().notNull().default([]),
  costConfirmedAt: timestamp("cost_confirmed_at", { withTimezone: true }),
  /** The user who confirmed the cost. No foreign key: the fact outlives the account. */
  costConfirmedBy: text("cost_confirmed_by"),
  /**
   * The AI searches that confirmation named. Only these are asked, and paid,
   * however many the instance switches on later (RANKH-129).
   */
  costConfirmedEngines: text("cost_confirmed_engines")
    .array()
    .notNull()
    .default([]),
  ...timestamps,
});

export const aiVisibilityQuestions = pgTable(
  "ai_visibility_questions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    cuid: text("cuid")
      .notNull()
      .unique("ai_visibility_questions_cuid_unique")
      .$defaultFn(() => createId()),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    state: text("state")
      .$type<"active" | "paused">()
      .notNull()
      .default("active"),
    ...timestamps,
  },
  (table) => ({
    projectIdx: index("ai_visibility_questions_project_idx").on(
      table.projectId,
    ),
  }),
);

/** The text of a question over time; the newest version is the current one. */
export const aiVisibilityQuestionVersions = pgTable(
  "ai_visibility_question_versions",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    questionId: bigint("question_id", { mode: "number" })
      .notNull()
      .references(() => aiVisibilityQuestions.id, { onDelete: "cascade" }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    questionIdx: index("ai_visibility_question_versions_question_idx").on(
      table.questionId,
    ),
    projectIdx: index("ai_visibility_question_versions_project_idx").on(
      table.projectId,
    ),
  }),
);

/** At most one run per project and UTC ISO week: the idempotency key of the paid work. */
export const aiVisibilityRuns = pgTable(
  "ai_visibility_runs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    cuid: text("cuid")
      .notNull()
      .unique("ai_visibility_runs_cuid_unique")
      .$defaultFn(() => createId()),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    /** Monday of the week, `YYYY-MM-DD`. */
    periodStart: date("period_start").notNull(),
    trigger: text("trigger").$type<"weekly" | "initial">().notNull(),
    state: text("state")
      .$type<"running" | "done" | "skipped">()
      .notNull()
      .default("running"),
    skipReason: text("skip_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => ({
    projectPeriodUnique: uniqueIndex(
      "ai_visibility_runs_project_period_unique",
    ).on(table.projectId, table.periodStart),
    runningIdx: index("ai_visibility_runs_running_idx")
      .on(table.createdAt)
      .where(sql`${table.state} = 'running'`),
  }),
);

export const aiVisibilityResults = pgTable(
  "ai_visibility_results",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: bigint("run_id", { mode: "number" })
      .notNull()
      .references(() => aiVisibilityRuns.id, { onDelete: "cascade" }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    questionVersionId: bigint("question_version_id", { mode: "number" })
      .notNull()
      .references(() => aiVisibilityQuestionVersions.id, {
        onDelete: "cascade",
      }),
    engine: text("engine").notNull(),
    state: text("state")
      .$type<"pending" | "done" | "no_answer" | "failed">()
      .notNull()
      .default("pending"),
    /** Null unless the state is `done`: no answer or a failure is never "not mentioned". */
    mentioned: boolean("mentioned"),
    linked: boolean("linked"),
    /** Plain text, sanitized. Foreign content: never rendered as HTML. */
    answerText: text("answer_text"),
    sources:
      jsonb("sources").$type<
        { url: string; title: string; domain: string }[]
      >(),
    failureCode: text("failure_code"),
    providerTaskId: text("provider_task_id"),
    /** Echoed by the provider; names this row when the post answer was lost. */
    tag: text("tag").notNull(),
    postedAt: timestamp("posted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    costUsd: numeric("cost_usd", { precision: 14, scale: 8, mode: "number" }),
  },
  (table) => ({
    runVersionEngineUnique: uniqueIndex(
      "ai_visibility_results_run_version_engine_unique",
    ).on(table.runId, table.questionVersionId, table.engine),
    providerTaskUnique: uniqueIndex(
      "ai_visibility_results_provider_task_unique",
    ).on(table.providerTaskId),
    projectIdx: index("ai_visibility_results_project_idx").on(table.projectId),
    versionIdx: index("ai_visibility_results_version_idx").on(
      table.questionVersionId,
    ),
    pendingIdx: index("ai_visibility_results_pending_idx")
      .on(table.postedAt)
      .where(sql`${table.state} = 'pending'`),
  }),
);

// Seitenvergleich: one analysis of a tracked keyword's own page against one or
// two other pages. Append-only snapshots; rows change only while the run is in
// progress (migration 0100). The partial unique index is the one-running guard.
export const pageComparisons = pgTable(
  "page_comparisons",
  {
    ...idColumns("page_comparisons"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    trackedKeywordId: bigint("tracked_keyword_id", { mode: "number" })
      .notNull()
      .references(() => trackedKeywords.id, { onDelete: "cascade" }),
    keyword: text("keyword").notNull(),
    device: text("device").$type<SerpKeywordDevice>().notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    status: text("status")
      .$type<PageComparisonStatus>()
      .notNull()
      .default("running"),
    serpDate: date("serp_date"),
    serpContext: jsonb("serp_context").$type<ComparisonSerpContext>(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    keywordCreatedIdx: index("page_comparisons_keyword_created_idx").on(
      table.trackedKeywordId,
      table.createdAt.desc(),
    ),
    projectCreatedIdx: index("page_comparisons_project_created_idx").on(
      table.projectId,
      table.createdAt.desc(),
    ),
    oneRunning: uniqueIndex("page_comparisons_one_running")
      .on(table.trackedKeywordId)
      .where(sql`${table.status} = 'running'`),
  }),
);

/** One page of a comparison: slot 0 is the own page, slots 1 and 2 the rivals. */
export const pageComparisonPages = pgTable(
  "page_comparison_pages",
  {
    ...idColumns("page_comparison_pages"),
    comparisonId: bigint("comparison_id", { mode: "number" })
      .notNull()
      .references(() => pageComparisons.id, { onDelete: "cascade" }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    slot: smallint("slot").$type<0 | 1 | 2>().notNull(),
    role: text("role").$type<ComparisonPageRole>().notNull(),
    url: text("url").notNull(),
    finalUrl: text("final_url"),
    domain: text("domain").notNull(),
    status: text("status")
      .$type<ComparisonPageStatus>()
      .notNull()
      .default("queued"),
    statusReason: text("status_reason").$type<ComparisonPageReason>(),
    httpStatus: smallint("http_status"),
    rendered: boolean("rendered").notNull().default(false),
    rank: integer("rank"),
    serp: jsonb("serp").$type<ComparisonSerpPage>(),
    signals: jsonb("signals").$type<PageComparisonSignals>(),
    lighthouse: jsonb("lighthouse").$type<ComparisonLighthouse>(),
    lighthouseRunsDone: smallint("lighthouse_runs_done").notNull().default(0),
    score: jsonb("score").$type<PageComparisonScore>(),
    scoreTotal: smallint("score_total"),
    extractionVersion: integer("extraction_version").notNull(),
    scoreVersion: integer("score_version").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    comparisonSlotUnique: uniqueIndex(
      "page_comparison_pages_comparison_slot_unique",
    ).on(table.comparisonId, table.slot),
    projectIdx: index("page_comparison_pages_project_idx").on(table.projectId),
  }),
);

/** Paid backlink reads of a compared page; appended, a refresh adds a row. */
export const pageComparisonBacklinkReads = pgTable(
  "page_comparison_backlink_reads",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    pageId: bigint("page_id", { mode: "number" })
      .notNull()
      .references(() => pageComparisonPages.id, { onDelete: "cascade" }),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    found: boolean("found").notNull(),
    backlinks: integer("backlinks"),
    referringDomains: integer("referring_domains"),
    referringPages: integer("referring_pages"),
    rank: integer("rank"),
    backlinksSpamScore: integer("backlinks_spam_score"),
    cached: boolean("cached").notNull().default(false),
    costUsd: numeric("cost_usd", { precision: 12, scale: 8 }),
    ledgerEntryId: bigint("ledger_entry_id", { mode: "number" }),
  },
  (table) => ({
    pageFetchedIdx: index("page_comparison_backlink_reads_page_fetched_idx").on(
      table.pageId,
      table.fetchedAt.desc(),
    ),
  }),
);
