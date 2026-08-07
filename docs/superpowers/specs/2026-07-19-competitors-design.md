# Competitor Tracking — Design

**Date:** 2026-07-19
**Status:** Approved

## Goal

Replace the empty `serp-tracking/competitors/index.vue` stub with a real feature: users add competitor domains explicitly; the system derives each competitor's rank per tracked keyword from already-collected SERP snapshot data (no new scraping/DataForSEO cost). The page also surfaces auto-suggested competitor domains based on how often a domain appears across the project's tracked-keyword SERPs, with a persistent per-project decline list and a static cross-project blocklist for aggregators/social platforms.

## Data model

Two new plain relational tables (not hypertables), following `idColumns`/`timestamps` convention:

```ts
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
```

Domain values are stored normalized (lowercase, no `www.`, no scheme/path — same normalization applied when matching against `serp_rankings.items[].domain`).

### Migration

Hand-authored `server/db/migrations/postgres/0026_tracked_competitors.sql` (idx 26, tag `0026_tracked_competitors`, `breakpoints: true`), same style as `0024_serp_rank_tracker.sql`: two `CREATE TABLE IF NOT EXISTS`, idempotent FK constraint blocks, indexes last.

## Aggregator blocklist

New constant in `shared/utils/aggregator-domain-blocklist.ts`:

```ts
export const AGGREGATOR_DOMAIN_BLOCKLIST = [
  "facebook.com",
  "instagram.com",
  "linkedin.com",
  "youtube.com",
  "wikipedia.org",
  "yelp.com",
  "bark.com",
  "amazon.com",
  "amazon.de",
  "tripadvisor.com",
  "tripadvisor.de",
  "x.com",
  "twitter.com",
  "pinterest.com",
] as const;
```

Static, code-only (no DB table, no UI to manage it in this pass — YAGNI).

## Rank derivation (no new scraping)

New server util `server/utils/tracked-competitors.ts`:

- `resolveCompetitorRanking(projectId, domain)` → for each of the project's active tracked keywords, reads the latest `serp_rankings` row for that keyword's `serpKeywordId` and searches `items[]` for an entry whose `domain` matches (normalized). Returns `{ keywordId, keyword, rank | null }[]` (`null` = not found in top 100 that day).
- `summarizeCompetitor(rankings)` → `{ avgPosition: number | null, visibilityPct: number, overlapCount: number }` — `avgPosition` averages only the keywords where the competitor ranked; `visibilityPct` = ranked-keyword-count / total-tracked-keyword-count; `overlapCount` = count of keywords where competitor ranks (duplicate of the numerator, kept as an explicit separate field per the spec's stated column set).

## Suggestion engine

New server util function `suggestCompetitorDomains(projectId)`:

1. For each active tracked keyword, read its latest `serp_rankings.items[]`.
2. Count domain occurrences across all keywords (one count per keyword where the domain appears at least once, not per-item — a domain appearing twice in one day's top-100 for the same keyword counts once).
3. Exclude: the project's own root domain (`projects.rootUrl`, normalized), domains already in `tracked_competitors` for this project, domains in `tracked_competitor_declines` for this project, domains in `AGGREGATOR_DOMAIN_BLOCKLIST`.
4. Keep domains with occurrence count ≥ 3.
5. Sort descending by occurrence count.

## Backend endpoints

`server/api/projects/[cuid]/competitors/`:

- `GET /` → `{ competitors: CompetitorDto[] }` (`id, domain, label, avgPosition, visibilityPct, overlapCount`).
- `POST /` → body `{ domain: string; label?: string }`, normalizes domain, inserts (409/ignore on duplicate).
- `DELETE /[id]`.
- `GET /suggestions` → `{ suggestions: { domain: string; occurrenceCount: number }[] }`.
- `POST /suggestions/[domain]/decline` → inserts into `tracked_competitor_declines` (domain in URL path, `encodeURIComponent`'d).

## Frontend

### `serp-tracking/competitors/index.vue` (rewrite from stub)

- **Vorgeschlagene Konkurrenten** section (only rendered if suggestions non-empty): each row shows domain + occurrence count, "Hinzufügen" button (POST `/competitors` then refresh both lists) and "Ablehnen" button (POST decline, removes from suggestion list client-side + refresh).
- **Add form**: domain text input + optional label input, posts to `POST /competitors`.
- **Tracked competitors table**: Domain, Label, Ø-Position, Sichtbarkeit % (formatted), Overlap-Count, "Entfernen" button (`DELETE /competitors/[id]`).
- Empty state when no competitors tracked yet and no suggestions available: existing stub copy retained as fallback.

## Non-goals

- No per-competitor detail/history page.
- No new DataForSEO scraping for domains outside the project's own tracked-keyword SERPs.
- No UI to manage the aggregator blocklist (code-only, static).
- No i18n.

## Verification

- `pnpm typecheck` clean.
- Migration applies cleanly (idempotent).
- Tests: `resolveCompetitorRanking`/`summarizeCompetitor` (rank found/not-found cases), `suggestCompetitorDomains` (threshold, exclusions — own domain, already-tracked, declined, blocklisted), endpoints (add/remove/decline/suggest, cross-tenant 404s), competitors page (suggestions section conditional render, add/remove/decline wiring).
- Full suite: no new failures vs baseline.
