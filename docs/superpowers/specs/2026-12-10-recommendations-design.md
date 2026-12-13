# Maßnahmen: actions per page with steps that tick themselves (RANKH-13)

**Date:** 2026-12-10 · **Base:** `cd3058e` · **Design:** board "Maßnahmen · gewählt" in design artifact `4b86ec97-e56e-48b6-930b-4ccff9833de6` (version 4). The board was chosen from variants A–E on the same canvas: B (opportunities per page) with the steps of E.

The API contract is `shared/types/recommendations.ts`. Read it first; this document explains the rules behind each field.

## Decisions

- One page "Maßnahmen" directly under "Übersicht" in the sidebar, route `/project/[project]/recommendations`.
- Opportunities are grouped **per page**. Each card shows what Search Console, SERP tracking, the site audit and Core Web Vitals know about that URL.
- **Steps tick themselves.** Every step is tied to a check or measured value and is done when newer data shows it done. Steps that data cannot check are not offered.
- **No "Übernehmen", no "Später", no manual done.** A card appears when the data carries it and disappears when it does not. No dismissal table.
- When every step of a card is done, the card moves to "Umgesetzt" and the effect is measured automatically (28 days before vs after). No annotation is written.
- "Striking Distance" leaves the Search Console nav group. The page `/search-console/opportunities`, its route and band stay unchanged; it is linked from the "Chancen" header and from the Search Console overview.
  Update 2026-12-13: it is back as a sub-page of "Maßnahmen".
- `server/services/performance/attention.ts` and `server/api/projects/[cuid]/attention.get.ts` are removed (no UI calls them); their cases become rules.

## Page layout

1. Header: "Maßnahmen", one sentence, "Stand <computedAt> · 28 Tage bis <window.endDate>".
2. **Beheben** (`rules.fix`): one row per rule: severity dot, title with count, one sentence from `params`, source tag, count, clicks at stake (or "–"), one link button to `path`.
3. **Chancen** (`cards`): one card per page, first card open, others collapsed. Collapsed: URL, a one-line summary built from signals, "n von m erledigt" with a bar, "≈ +X Klicks" plus basis ("in 28 Tagen auf Position 5" for `reach`, "bei CTR im Schnitt des Rangs" for `snippet`), chevron. Open: four source columns (Search Console, SERP, Site-Audit, Core Web Vitals), then the steps with check circles, source tag, done date or next check. Header link "Alle Suchanfragen auf Position 5–20" to `/search-console/opportunities`.
4. **Umgesetzt** (`done`): URL with the steps' short names, before → after clicks and position, verdict or "misst, Tag n von 28" with a bar.
5. **Aufräumen** (`rules.tidy`): collapsed by default, rows like Beheben.

States: loading; no Search Console (`hasSearchConsole: false`: Beheben and Aufräumen still render, Chancen explains what connecting adds); no computation yet (`computedAt: null`: "Erste Berechnung heute Nacht"); nothing to do per section; error. German and English. Works at 390 px (columns stack) and with a keyboard (card headers are buttons with `aria-expanded`).

## Rules (Beheben, Aufräumen)

Pure functions in `server/services/recommendations/rules/`, one file each, from loaded facts to zero or one `RecommendationRule`. Counting happens in SQL (`COUNT`, `LIMIT`), never by loading all pages or queries.

| Key | Section | Hit | Path |
|---|---|---|---|
| `fix-http-errors` | fix | pages with 4xx/5xx on the last status check | `/onpage/pages?httpStatus=4xx` (or 5xx when only those) |
| `fix-noindex-with-traffic` | fix | pages with `noindex` meta robots or robots-blocked that had Search Console clicks in the window | filtered pages list |
| `fix-canonical-elsewhere` | fix | pages with clicks in the window whose canonical points to another URL | filtered pages list |
| `fix-left-top-10` | fix | tracked keywords in the top 10 at the previous measurement and not now | SERP keyword list |
| `fix-audit-critical` | fix | critical findings of the latest completed audit run | `/onpage/audit/<runCuid>?tab=issues&severity=critical` |
| `tidy-sitemap-missing` | tidy | pages not in any live sitemap | `/onpage/sitemaps` |
| `tidy-queries-without-target` | tidy | keyword queries without a target page (excluding the "unassigned" row) | `/search-console/queries` |
| `tidy-untracked-top-queries` | tidy | of the top 10 queries by clicks in the window, those not tracked | `/serp-tracking/keywords` |

`clicksAtStake` = window clicks of the affected pages or queries; `null` for rules without click data. `params` carry the example for the sentence (largest affected URL or keyword with its numbers). Rows sort by `clicksAtStake` desc, then count.

## Chancen

**Window:** 28 days ending on the newest date in `gsc_daily` for the project's properties (same rule as striking distance). Previous window: the 28 days before it.

**Candidate queries per page** from `gsc_daily_query_page` (no country), aggregated over the window, impression-weighted position (`SUM(position*GREATEST(impressions,1))/SUM(GREATEST(impressions,1))`), CTR from sums:

- `reach`: position in [5, 20] and ≥ 10 impressions. Use the constants in `shared/utils/striking-distance.ts`.
- `snippet`: position ≤ 10, ≥ 50 impressions, and CTR below the project average CTR of its position bucket (same buckets as `queryCtrOpportunities`).

A **candidate page** is a `page_url` with at least one candidate query. `pageId` is the `pages` cuid when a row with that URL exists.

**Possible clicks** per query: `reach` → `impressions × max(0, expectedCtr(5) − ctr)`; `snippet` → `impressions × max(0, bucketCtr − ctr)`. Card value = sum, rounded to a whole number (0 when below 0.5; the UI shows "< 1"). `basis` = the kind contributing more possible clicks. Order: possible clicks desc, impressions desc, URL. At most 20 open cards.

**Default CTR curve:** new `shared/utils/ctr-curve.ts`, `DEFAULT_CTR_CURVE` (fractions) and `expectedCtr(position)` (rounds to the nearest whole rank, clamps to 1–20, 0 beyond 20). Values: 1: 0.28, 2: 0.155, 3: 0.11, 4: 0.08, 5: 0.06, 6: 0.045, 7: 0.035, 8: 0.028, 9: 0.023, 10: 0.02, 11: 0.015, 12: 0.013, 13: 0.012, 14: 0.011, 15: 0.01, 16: 0.009, 17: 0.009, 18: 0.008, 19: 0.008, 20: 0.007. Comment: rounded from aggregated organic CTR studies, a placeholder until RANKH-1 adds a per-project curve. No third-party names in comments or UI.

**Signals** (see the types for fields):

- `gsc`: up to 5 candidate queries, most possible clicks first; `change` = previous-window position minus current; page clicks, impressions, CTR from the same table.
- `serp`: the top query (most possible clicks), matched to a tracked keyword of the project by normalised text (`normalizeProjectKeywordQuery`). Tracked: latest rank, change vs 7 days ago, number of organic results between position 5 and the own rank, local pack present. Untracked: `{ status: "untracked", keyword }`.
- `audit`: the latest **completed** run of the project. URL fetched in it → title length, distinct internal source pages linking to it (`audit_links` of that run, `to_page_id` = the page, source ≠ itself), site median of that number over fetched content pages, word count. Not fetched → `not_fetched`. No run → `none`.
- `cwv`: latest mobile run for the page in `cwv_runs`; statuses from `server/services/cwv/report.ts`.

## Steps

Pure functions in `server/services/recommendations/steps/`, one per key: `evaluate(facts) → { applies: boolean, params, suggestions } | null` where `null` means "cannot be judged with current data" (e.g. no audit run): such a step is not created, and an existing one keeps its status.

| Key | Source | Applies when | `nextCheck` |
|---|---|---|---|
| `track-top-query` | serp | the card's top query is not tracked | `now` |
| `shorten-title` | audit | finding `title-too-long` on the URL in the latest completed run | `audit`, next scheduled run date |
| `write-meta-description` | audit | `missing-meta-description` or `meta-description-too-short` | `audit` |
| `query-in-title` | gsc | not every token of the top query (lowercased, split on non-letters, tokens < 3 chars and a small de/en stop-word list dropped) occurs in the page title or an H1 of the latest run | `audit` |
| `more-internal-links` | audit | fewer than 5 distinct internal source pages link to the URL; `suggestions`: up to 3 fetched content pages whose title or H1 shares a token with the top query and that do not link to it yet | `audit` |
| `expand-content` | audit | `thin-content` | `audit` |
| `add-alt-texts` | audit | `images-missing-alt` | `audit` |
| `fix-lcp` / `fix-inp` / `fix-cls` | cwv | latest mobile value is poor or needs improvement | `lighthouse`, date null |

Lifecycle, all in the compute job:

- A step that applies and is not on the card is added as `open`.
- An `open` step that no longer applies (and the evaluation was possible) becomes `done` with `done_at` = the date of the data that showed it (audit run finish date, CWV run date, today for tracking).
- A `done` step that applies again becomes `open`, `done_at` cleared.
- A card whose steps are all done (at least one step) becomes `state = done`, `done_at` = latest step `done_at`. It leaves Chancen.
- An open card whose page is no longer a candidate: deleted when no step is done; otherwise moved to done like above.
- A page that qualifies again after its card is done gets a new open card (unique only over open cards).

## Umgesetzt

For done cards with `done_at` in the last 90 days: `before` = 28 days ending the day before the cutoff, `after` = from the cutoff up to 28 days or the newest data day. Clicks and impressions from `gsc_daily_page` for the URL; position = impression-weighted over the card's queries (from `gsc_daily_query_page`). `daysMeasured` = days of data after the cutoff, max 28. Verdict when 28 days exist: `worked` if clicks rose ≥ 20 % and ≥ 3, or position improved by ≥ 1.0; `worse` if clicks fell ≥ 20 % and ≥ 3; else `none`. Before that: `measuring`. The response returns the 10 newest.

## Storage and job

Migration `0053_recommendations.sql` (next free number at the time of writing), `_journal.json`, schema, truncate list in the test harness:

- `recommendation_rules` (`project_id` FK cascade, `rule_key`, `section`, `source`, `count`, `clicks_at_stake` nullable, `params` jsonb, `path`, `computed_at`; PK `project_id, rule_key`). Replaced per project.
- `recommendation_cards` (`idColumns`, `project_id` FK cascade, `page_url`, `page_id` nullable FK set null, `state` `open|done`, `window_start`, `window_end`, `possible_clicks`, `basis`, `signals` jsonb, `first_seen_at`, `done_at` nullable, `effect` jsonb nullable, `computed_at`). Partial unique index `(project_id, page_url) WHERE state = 'open'`; index `(project_id, state, possible_clicks DESC)`.
- `recommendation_steps` (`card_id` FK cascade, `step_key`, `source`, `status`, `params` jsonb, `suggestions` jsonb, `next_check` jsonb, `first_seen_at`, `done_at` nullable; PK `card_id, step_key`).
- A small `recommendation_runs` row is not needed: `computed_at` on the rules and cards is enough; the project's latest `computed_at` comes from those rows (or a `recommendations_computed_at` column on a per-project row if simpler; pick one and document it).

Job `recommendations` (BullMQ queue, processor in `server/workers/processors/recommendations.ts`):

- Daily cron `40 6 * * *` UTC (after search volume at 06:00 and ranking alerts at 06:15, before the Monday ranking summary at 07:00), fan-out per project.
- Single-project enqueue with a deduplicating job id after: a completed audit run, a finished CWV batch for the project, a tracked keyword added, the end of `gsc-incremental` for the project.
- Per project a fixed number of queries independent of page count. One transaction writes rules, cards and steps.

Services in `server/services/recommendations/` (`compute.ts`, `report.ts`, `rules/`, `steps/`, `effect.ts`), repositories `recommendation-rule.repo.ts`, `recommendation-card.repo.ts`, `recommendation-step.repo.ts` plus queries added to the repositories that own the source tables. Layering per ADR-009.

## Read path and surfaces

- `GET /api/projects/[cuid]/recommendations` → `RecommendationsResponse`; reads only the recommendation tables (plus the project and property lookup). `GET /api/projects/[cuid]/recommendations/count` → `RecommendationsCountResponse` for the sidebar badge.
- Nav: "Maßnahmen" under "Übersicht" with badge = fix rows + open cards. "Striking Distance" removed from the Search Console group (update 2026-12-13: back as a sub-page of "Maßnahmen", which is now a foldable group with "Übersicht" and "Striking Distance"; the badge shows on the group while it is folded).
- Weekly ranking summary mail: section "Diese Woche zuerst" with the top fix row and the top 2 cards (URL, possible clicks, first open step), only when there is something. German and English.
- MCP: read tool `rankheld_list_recommendations` (`project_cuid`), same payload, same scope as the other project read tools, ownership-checked, in the isolation tests. URLs, titles and queries flagged as external data like other tools do.

## Tests

- Unit: every rule and step function (no data, one hit, boundary, done); `expectedCtr`; candidate and possible-clicks maths; lifecycle transitions (add, done, reopen, card done, card deleted, new card after done); verdict thresholds; route 401/404; page source tests; i18n key parity for the new namespace; nav tests.
- Integration on `TEST_DATABASE_URL`: the job against seeded GSC, audit, CWV and SERP rows writes the expected cards and steps; a second run after a new audit run without `title-too-long` marks `shorten-title` done with that run's date; the read route touches only recommendation tables; query count for 10 vs 1,000 candidate pages is equal; a page at position 4.9 / 20.1 / 9 impressions creates no reach candidate.
