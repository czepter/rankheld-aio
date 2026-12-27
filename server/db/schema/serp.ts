import {
  pgTable,
  text,
  boolean,
  timestamp,
  integer,
  bigserial,
  foreignKey,
  jsonb,
  uniqueIndex,
  date,
  real,
  doublePrecision,
  index,
  primaryKey,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { idColumns, timestamps } from "./_helpers";
import { projects } from "./projects-teams";
import { pages } from "./onpage-cwv-sitemaps";

// ─────────────────────────────────────────────────────────────────────────
// SERP Rank Tracker (Phase 0/1)
//
// Two-layer keyword model (see docs/superpowers/specs/2026-07-15-serp-rank-
// tracker-suite-design.md §3.1):
//   - serp_keywords  = TECHNICAL unit, global/project-agnostic, deduplicated on
//     (normalized_keyword, location_code, language_code, device). One row → one
//     DataForSEO task/day → shared by every project tracking the same term.
//   - tracked_keywords = PROJECT layer, references a serp_keyword and adds
//     project context (target page, source, active).
// The raw top-100 (serp_rankings) hangs off the technical unit, not the project.
// Search volume (keyword_search_volume) is device-independent.
// ─────────────────────────────────────────────────────────────────────────

// Technical tracking unit — the deduplicated SERP fetch target.
export const serpKeywords = pgTable(
  "serp_keywords",
  {
    ...idColumns("serp_keywords"),
    keyword: text("keyword").notNull(),
    normalizedKeyword: text("normalized_keyword").notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    device: text("device").notNull().default("desktop"),
    // Resolved cadence: MAX(fetch_frequency) across active tracked_keywords
    // referencing this unit. Not directly user-editable — recomputed by
    // recomputeSerpKeywordFrequency() whenever a tracked_keywords row changes.
    fetchFrequency: text("fetch_frequency").notNull().default("medium"),
    // How often the SERP is measured; drives the daily enqueue cron.
    active: boolean("active").notNull().default(true),
    lastEnqueuedAt: timestamp("last_enqueued_at", { withTimezone: true }),
    lastMeasuredAt: timestamp("last_measured_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => ({
    unitUnique: uniqueIndex("serp_keywords_unit_unique").on(
      table.normalizedKeyword,
      table.locationCode,
      table.languageCode,
      table.device,
    ),
    activeIdx: index("serp_keywords_active_idx").on(
      table.active,
      table.lastEnqueuedAt,
    ),
  }),
);

// One row per DataForSEO task dispatched for a serp_keywords unit. Not a
// column on serp_keywords (that table is pure current-state) — this is
// operational dispatch/retrieval bookkeeping, consumed by the reconcile
// sweep to find tasks that never got a working postback. retrieved_at is
// set whether the import happened via postback or reconcile, so a task
// never shows up as "still open" after either path succeeds.
export const serpTaskLog = pgTable(
  "serp_task_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    serpKeywordId: integer("serp_keyword_id")
      .notNull()
      .references(() => serpKeywords.id, { onDelete: "cascade" }),
    providerTaskId: text("provider_task_id").notNull(),
    enqueuedAt: timestamp("enqueued_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    retrievedAt: timestamp("retrieved_at", { withTimezone: true }),
    // Terminal marker for a task the reconcile sweep gave up on (past the
    // 3-day retry window, never retrieved). Distinct from retrieved_at: the
    // task never delivered a result. Presence removes the row from the open
    // index and from the stale-row sweep so it stops being re-task_get'd.
    abandonedAt: timestamp("abandoned_at", { withTimezone: true }),
    // What the provider reported for this task: the `cost` of the task_post
    // answer, overwritten by the cost of the retrieved result when that is
    // non-null. Null for tasks posted before the ledger existed.
    costUsd: doublePrecision("cost_usd"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    providerTaskIdUnique: uniqueIndex(
      "serp_task_log_provider_task_id_unique",
    ).on(table.providerTaskId),
    openIdx: index("serp_task_log_open_idx")
      .on(table.enqueuedAt)
      .where(
        sql`${table.retrievedAt} IS NULL AND ${table.abandonedAt} IS NULL`,
      ),
  }),
);

// One row per switch of a unit's resolved cadence, so past days are judged by
// the cadence they had and not by the current one.
export const serpKeywordFrequencyChanges = pgTable(
  "serp_keyword_frequency_changes",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    serpKeywordId: integer("serp_keyword_id").notNull(),
    previousFrequency: text("previous_frequency").notNull(),
    fetchFrequency: text("fetch_frequency").notNull(),
    changedAt: timestamp("changed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    // Named by hand: the generated name exceeds Postgres' 63 characters.
    serpKeywordFk: foreignKey({
      name: "serp_keyword_frequency_changes_unit_fk",
      columns: [table.serpKeywordId],
      foreignColumns: [serpKeywords.id],
    }).onDelete("cascade"),
    unitIdx: index("serp_keyword_frequency_changes_unit_idx").on(
      table.serpKeywordId,
      table.changedAt,
    ),
  }),
);

// Project-scoped keyword the user chose to track; references the technical unit.
export const trackedKeywords = pgTable(
  "tracked_keywords",
  {
    ...idColumns("tracked_keywords"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    serpKeywordId: integer("serp_keyword_id")
      .notNull()
      .references(() => serpKeywords.id, { onDelete: "cascade" }),
    // Denormalized copy so project lists render without a join to serp_keywords.
    keyword: text("keyword").notNull(),
    normalizedKeyword: text("normalized_keyword").notNull(),
    source: text("source").notNull().default("manual"), // manual | gsc
    targetPageId: integer("target_page_id").references(() => pages.id, {
      onDelete: "set null",
    }),
    targetPageUrl: text("target_page_url"),
    groupId: integer("group_id").references(() => trackedKeywordGroups.id, {
      onDelete: "set null",
    }),
    active: boolean("active").notNull().default(true),
    // Project's own cadence choice for this keyword: low|medium|high. See
    // shared/utils/serp-fetch-frequency.ts for the type and ordering.
    fetchFrequency: text("fetch_frequency").notNull().default("medium"),
    // When this tracking last became active (set on false -> true, see
    // tracked-keyword.repo.ts `update`). The reconcile sweep reads it so a
    // paused unit gets no placeholder for the days it was not measured.
    activatedAt: timestamp("activated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    // Newest measurement day (UTC, compared with serp_rankings.date) the
    // ranking-alert run has evaluated; NULL = never. See migration 0041 and
    // server/services/notifications/alert-freshness.ts.
    alertEvaluatedThrough: date("alert_evaluated_through"),
    ...timestamps,
  },
  (table) => ({
    projectSerpUnique: uniqueIndex("tracked_keywords_project_serp_unique").on(
      table.projectId,
      table.serpKeywordId,
    ),
    projectIdx: index("tracked_keywords_project_idx").on(table.projectId),
    serpKeywordIdx: index("tracked_keywords_serp_keyword_idx").on(
      table.serpKeywordId,
    ),
  }),
);

export const trackedKeywordGroups = pgTable(
  "tracked_keyword_groups",
  {
    ...idColumns("tracked_keyword_groups"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    ...timestamps,
  },
  (table) => ({
    projectNameUnique: uniqueIndex(
      "tracked_keyword_groups_project_name_unique",
    ).on(table.projectId, table.name),
    projectIdx: index("tracked_keyword_groups_project_idx").on(table.projectId),
  }),
);

export const trackedKeywordGroupRules = pgTable(
  "tracked_keyword_group_rules",
  {
    ...idColumns("tracked_keyword_group_rules"),
    groupId: integer("group_id")
      .notNull()
      .references(() => trackedKeywordGroups.id, { onDelete: "cascade" }),
    mode: text("mode").notNull(),
    term: text("term").notNull(),
    normalizedTerm: text("normalized_term").notNull(),
    ...timestamps,
  },
  (table) => ({
    groupModeTermUnique: uniqueIndex(
      "tracked_keyword_group_rules_group_mode_term_unique",
    ).on(table.groupId, table.mode, table.normalizedTerm),
    groupIdx: index("tracked_keyword_group_rules_group_idx").on(table.groupId),
  }),
);

export const trackedCompetitors = pgTable(
  "tracked_competitors",
  {
    ...idColumns("tracked_competitors"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    label: text("label"),
    ...timestamps,
  },
  (table) => ({
    projectDomainUnique: uniqueIndex(
      "tracked_competitors_project_domain_unique",
    ).on(table.projectId, table.domain),
    projectIdx: index("tracked_competitors_project_idx").on(table.projectId),
  }),
);

export const trackedCompetitorDeclines = pgTable(
  "tracked_competitor_declines",
  {
    ...idColumns("tracked_competitor_declines"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    ...timestamps,
  },
  (table) => ({
    projectDomainUnique: uniqueIndex(
      "tracked_competitor_declines_project_domain_unique",
    ).on(table.projectId, table.domain),
    projectIdx: index("tracked_competitor_declines_project_idx").on(
      table.projectId,
    ),
  }),
);

// T1 raw hypertable — the measured SERP for a technical unit on a given day.
// Keyed on serp_keyword_id (not project): the top-100 is identical for everyone.
export const serpRankings = pgTable(
  "serp_rankings",
  {
    serpKeywordId: integer("serp_keyword_id")
      .notNull()
      .references(() => serpKeywords.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    // Domain/rank of the #1 organic result that day (items[0]), null only for
    // a day with zero organic items. Convenience for "who holds #1" rollups —
    // the full per-domain breakdown still lives in `items`. Rows written
    // before this was populated have both columns null.
    topDomain: text("top_domain"),
    topDomainRank: integer("top_domain_rank"),
    // Full parsed organic top-100 for the day: [{ rank, url, domain, title }],
    // plus optional per-item extras (description/breadcrumb/rankAbsolute/
    // isFeaturedSnippet/highlighted/links) added later — historical rows
    // predate these keys, so every reader must treat them as possibly absent.
    items: jsonb("items").notNull(),
    // SERP feature flags present that day: ["featured_snippet","people_also_ask"].
    features: text("features").array().notNull().default([]),
    // Non-organic feature-block entries with position + owner where DataForSEO
    // provides one: [{ type, rank, domain, url, title }]. Empty for rows
    // fetched before this was added. See parseSerpPayload for what's captured
    // per feature type.
    featureItems: jsonb("feature_items").notNull().default([]),
    // The AI overview's answer: [{ title, text, sourceUrls }]. Null = not read
    // (rows written before this column and not reprocessed since).
    aiOverviewSections: jsonb("ai_overview_sections"),
    resultCount: integer("result_count").notNull().default(0),
    // SERP-level metadata straight off the task result row.
    seResultsCount: integer("se_results_count"),
    checkUrl: text("check_url"),
    itemTypes: text("item_types").array().notNull().default([]),
    spellCorrection: text("spell_correction"),
    refinementChips: text("refinement_chips").array().notNull().default([]),
    providerTaskId: text("provider_task_id"),
    // Key into the `serpRaw` unstorage mount holding the untouched postback
    // JSON, for reprocessing if parsing logic changes later. Null for
    // rankings written before this was added.
    rawStorageKey: text("raw_storage_key"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("serp_rankings_unique").on(
      table.serpKeywordId,
      table.date,
    ),
    keywordDateIdx: index("serp_rankings_keyword_date_idx").on(
      table.serpKeywordId,
      table.date.desc(),
    ),
  }),
);

// The project's own place in a stored SERP, computed once when the SERP is
// stored. T1 hypertable keyed on the DOMAIN, not on a project: the own position
// depends on the technical unit and the domain only, so projects that track the
// same domain share rows, and a project that changes its domain needs rows for
// the new domain only. One row per (unit, domain, day) whenever the day has a
// serp_rankings row: `rank` null means "measured, not in the stored top list"
// and is distinct from "no row" (not computed yet, readers fall back to
// serp_rankings.items). Values are exactly what `ownItemForDomain` and
// `ownDuplicateUrls` give for that day's items (server/services/serp/own-position.ts).
export const serpOwnPositions = pgTable(
  "serp_own_positions",
  {
    serpKeywordId: integer("serp_keyword_id")
      .notNull()
      .references(() => serpKeywords.id, { onDelete: "cascade" }),
    // Comparable form of the project domain: punycode, lower case, no www.
    domain: text("domain").notNull(),
    date: date("date").notNull(),
    // Best organic rank of the domain that day; null when it is not in the list.
    rank: integer("rank"),
    // URL and title of that best item; null together with rank.
    url: text("url"),
    title: text("title"),
    // Every own URL on the SERP when there is more than one (cannibalization),
    // otherwise empty.
    duplicateUrls: text("duplicate_urls").array().notNull().default([]),
    computedAt: timestamp("computed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    // Serves the range read and the latest-per-(unit, domain) read (a backward
    // scan of the same index).
    unique: uniqueIndex("serp_own_positions_unique").on(
      table.serpKeywordId,
      table.domain,
      table.date,
    ),
  }),
);

// Per-measurement diagnostics — one row per technical unit and UTC day (see
// migration 0038). `depth_fetched` is the GAPLESS depth from position 1, so an
// absent own domain only means "not ranking" when status = 'ok'. No position
// column: the unit is shared across projects, the own position is derived from
// serp_rankings.items for a project domain at read time.
export const serpMeasurements = pgTable(
  "serp_measurements",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    serpKeywordId: integer("serp_keyword_id")
      .notNull()
      .references(() => serpKeywords.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    // ok | partial | failed | empty | unknown_legacy (CHECK in the migration).
    status: text("status").notNull(),
    depthRequested: integer("depth_requested").notNull(),
    depthFetched: integer("depth_fetched"),
    pagesRequested: integer("pages_requested").notNull(),
    pagesOk: integer("pages_ok").notNull(),
    failedPages: integer("failed_pages").array().notNull().default([]),
    provider: text("provider").notNull().default("dataforseo"),
    providerTaskId: text("provider_task_id"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    retryCount: integer("retry_count").notNull().default(0),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }).notNull(),
    serpFeatures: jsonb("serp_features"),
    // DataForSEO's poisoned-SERP check swapped in results from Google's Web mode
    // (`from_web`): the first answer for this day was a poisoned page.
    restoredFromWeb: boolean("restored_from_web").notNull().default(false),
  },
  (table) => ({
    unitDateUnique: uniqueIndex("serp_measurements_unit_date_unique").on(
      table.serpKeywordId,
      table.date,
    ),
    dateIdx: index("serp_measurements_date_idx").on(table.date),
  }),
);

// Search volume from DataForSEO Keywords Data API (Google Ads). Device-
// independent; attaches to the (normalized_keyword, location, language) unit.
export const keywordSearchVolume = pgTable(
  "keyword_search_volume",
  {
    normalizedKeyword: text("normalized_keyword").notNull(),
    locationCode: integer("location_code").notNull(),
    languageCode: text("language_code").notNull(),
    searchVolume: integer("search_volume"),
    cpc: real("cpc"),
    competitionIndex: integer("competition_index"),
    competition: text("competition"), // DataForSEO's LOW|MEDIUM|HIGH label
    lowTopOfPageBid: real("low_top_of_page_bid"),
    highTopOfPageBid: real("high_top_of_page_bid"),
    monthlySearches: jsonb("monthly_searches"), // [{ year, month, searchVolume }]
    fetchedAt: timestamp("fetched_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    unique: uniqueIndex("keyword_search_volume_unique").on(
      table.normalizedKeyword,
      table.locationCode,
      table.languageCode,
    ),
  }),
);

// Cached copies of DataForSEO's location/language reference lists (refreshed
// via the dataforseo-locations-sync worker task, manual or monthly cron).
export const dataforseoLocations = pgTable(
  "dataforseo_locations",
  {
    ...idColumns("dataforseo_locations"),
    locationCode: integer("location_code").notNull(),
    locationName: text("location_name").notNull(),
    locationCodeParent: integer("location_code_parent"),
    countryIsoCode: text("country_iso_code").notNull(),
    locationType: text("location_type").notNull(),
    // Derived at sync time: DataForSEO's per-location language data, or the
    // country-iso-code fallback map for gaps/ambiguous multi-language countries.
    defaultLanguageCode: text("default_language_code").notNull(),
    // Languages the provider's research (Labs) data covers for this location,
    // from the monthly locations sync. NULL = not covered (RANKH-49).
    labsLanguageCodes: text("labs_language_codes").array(),
    ...timestamps,
  },
  (table) => ({
    locationCodeUnique: uniqueIndex("dataforseo_locations_code_unique").on(
      table.locationCode,
    ),
    typeIdx: index("dataforseo_locations_type_idx").on(table.locationType),
    countryTypeIdx: index("dataforseo_locations_country_type_idx").on(
      table.countryIsoCode,
      table.locationType,
    ),
  }),
);

export const dataforseoLanguages = pgTable(
  "dataforseo_languages",
  {
    ...idColumns("dataforseo_languages"),
    languageCode: text("language_code").notNull(),
    languageName: text("language_name").notNull(),
    ...timestamps,
  },
  (table) => ({
    languageCodeUnique: uniqueIndex("dataforseo_languages_code_unique").on(
      table.languageCode,
    ),
  }),
);

/**
 * A unit's result that a project does not see for a day, because the project
 * was over its limit when the task was posted. No row means visible. Every
 * project-scoped read of `serp_measurements` and `serp_rankings` filters on it.
 */
export const serpDayWithheld = pgTable(
  "serp_day_withheld",
  {
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    serpKeywordId: integer("serp_keyword_id")
      .notNull()
      .references(() => serpKeywords.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    pk: primaryKey({
      columns: [table.projectId, table.serpKeywordId, table.date],
    }),
    unitDateIdx: index("serp_day_withheld_unit_date_idx").on(
      table.serpKeywordId,
      table.date,
    ),
  }),
);
