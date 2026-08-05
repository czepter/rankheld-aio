# SERP Tracking UI Redesign

Date: 2026-08-03
Branch: `feat/serp-ui-overhaul`

## Problem

The four SERP tracking surfaces mix incompatible jobs and duplicate each other.

**Rankings** (`serp-tracking/rankings/index.vue`) renders the tracked-keyword list
twice: once as three "Trend" cards (pages / keywords / groups, each with
top|up|down tabs — nine sub-views), then again as a full keyword table at the
bottom. The bottom table repeats the Keywords page's columns minus its settings
cells.

**Keywords** (`serp-tracking/keywords/index.vue`) is a settings form wearing a
data-table costume. Twelve columns, of which five are read-only analysis
(position, change, volume, ranking URL, features) and four are inline config
`<select>`s (target page, group, frequency) plus an action button. There is no
bulk edit, so assigning target pages across 200 keywords means 200 dropdowns.
The `@click.stop` handlers those cells need also block row navigation, so rows
do not open the detail page.

**Configuration is scattered across three surfaces** with nothing indicating
where to change what: the track-keyword dialog, the inline selects on the
listing, and `serp-tracking/settings.vue` (location/language defaults only).

**Keyword detail** (`rankings/[keyword].vue`) maps `gscClicks` into its chart
data at line 82 but only ever selects `exactRank`, so the series is dead. It
renders all eleven SERP feature badges with the absent ones greyed out. Best
and worst position carry no date window.

**Groups** (`keywords/groups/index.vue`) shows cards with name, keyword count
and average position — no trend, no rules, no edit or delete. The DTO already
carries `change` and `rankedCount`; the page ignores both.

**SERP snapshot** (`SerpSnapshotList.vue`) is the richest data on the detail
page and the worst-served. Up to 100 organic results with title, URL,
breadcrumb and two-line description are packed into one cell of a three-column
grid, uncapped and unpaginated. `measuredAt` and `previousMeasuredAt` are never
rendered, so every delta badge and "Neu" badge diffs against an unnamed date.
`featureItems` and `rankAbsolute` are ignored, so the list shows a clean
organic ladder while the real SERP had an AI overview above result 1 and a
local pack at position 3. Own results below rank 10 require scrolling past
every competitor.

## Guiding split

- **Rankings** — overview and aggregation.
- **Keywords** — tabular listing.
- **Detail** — the single-keyword surface, including its configuration.
- **Gruppen** — group-level aggregation and rule management.

Both Rankings and Keywords drill into detail.

## 1. Rankings — `serp-tracking/rankings`

Removal only. Delete the bottom keyword table, its `AppPrototypeToolbar`
search, and the refs that become unreachable: `search`, `filtered`,
`rankingColumns`, `rankingRows`, `rowFor`, `rowTo`. The KPI strip, trend chart
and three trend cards stay exactly as they are.

The existing "mehr →" links to Keywords and Gruppen become the real drill-in,
which is honest once the duplicate table is gone.

Nothing is added. Roughly 90 lines are removed.

## 2. Keywords — `serp-tracking/keywords`

A pure tabular listing. Rows navigate to `rankings/[keyword]`, which works once
the `@click.stop` select cells are gone.

**Columns:** Keyword, Position, Δ, Volumen, Ranking-URL (with the existing
cannibalization flag), SERP-Features, Device, Frequenz (read-only badge),
Status (read-only badge), Zuletzt gemessen.

Zuletzt gemessen is new and renders `lastMeasuredAt` as relative time. The
field is already on `TrackedKeywordDto`; no backend change.

Removed: the `targetPage`, `group` and `frequency` `<select>` cells, and the
`actions` column.

**Toolbar:** the existing search, plus a status filter (`Aktiv | Pausiert |
Alle`, defaulting to Aktiv) and a group filter dropdown.

The status filter replaces the dimmed inactive list currently rendered below
the table. Paused keywords gain the same columns, sorting and bulk actions as
active ones.

The group filter has no matching column by design. It exists so that bulk group
assignment has visible confirmation — without it the data lands somewhere the
listing cannot show. Filtering is not editing, so the table stays a listing.

**Bulk actions:** a checkbox column. Selecting one or more rows reveals a bulk
bar: *n ausgewählt*, Gruppe zuweisen, Zielseite zuweisen, Frequenz setzen,
Pausieren / Reaktivieren.

The bar posts to dedicated bulk endpoints: `bulk-group`, `bulk-target-page`
and `bulk-active`, alongside the `bulk-frequency` route that already exists.

> Revised during planning. The original design called for `Promise.all` over
> the per-keyword `PATCH` and no new endpoint. Planning found
> `server/api/projects/[cuid]/tracked-keywords/bulk-frequency.post.ts` already
> in the codebase — an established pattern for exactly this, backed by
> `bulkUpdateTrackedKeywordFetchFrequency` in `writes.ts`. Fanning out N
> requests from the client alongside an existing bulk route would have been
> gratuitous divergence. The new endpoints delegate per-keyword to
> `updateTrackedKeyword`, so ownership checks and group-pin semantics stay in
> one place.

## 3. Keyword detail — `rankings/[keyword]`

**Tracking panel (new).** Zielseite, Gruppe, Frequenz, Device, Location, Aktiv
— the controls that left the listing, inline-editable here. Detail is the
single-keyword configuration home. Reuses the existing per-keyword `PATCH`.

**Best/worst position gain a window.** Both are labelled against the selected
date range and show when they occurred (`Bestposition · 3 — am 14. Juli`).
Requires `bestPositionDate` and `worstPositionDate` from the detail service.

**Chart gains GSC clicks.** Wire the already-fetched `gscClicks` as a second
series so a rank change can be read against whether it earned clicks. Resolves
the dead mapping at `[keyword].vue:82`.

**Features show only what is present.** Render the features actually on this
SERP, marked owned versus present, with absent ones collapsed behind a count
("+8 nicht vorhanden"). Replaces the eleven-badge wall of greyed-out flags.

## 4. SERP snapshot — `SerpSnapshotList.vue`

Promoted out of the three-column grid into its own full-width section.

**Datestamp and diff window.** The header renders `SERP am 3. Aug ·
Veränderung ggü. 1. Aug` from `measuredAt` and `previousMeasuredAt`. Both are
already on the DTO. This makes every existing Δ badge and "Neu" badge legible.

**SERP features interleaved.** `featureItems` merge into the list at their
actual positions, ordered by `rankAbsolute`, rendered as blocks visually
distinct from organic rows. AI overview, local pack, PAA and shopping appear
where they sit on the real SERP rather than being invisible.

**Windowed with a jump to own result.** Top 10 renders by default. The own
result is always reachable via a `Dein Ergebnis → Pos. 34` control that scrolls
to it, and the remainder sits behind "Alle 100 anzeigen". Caps page height.

**Own-domain matching bug.** `SerpSnapshotList.vue:64,73` compares
`item.domain === snapshot.ownDomain` exactly, while `[keyword].vue:154`
normalizes the `www.` prefix and accepts `.endsWith('.' + needle)`. An own
subdomain therefore renders as a competitor on the same page that counts it as
owned in the features card. The snapshot list adopts the normalizing
comparison. This is a defect fix, not a design change.

Out of scope: ghost rows for URLs that dropped out of the SERP since the last
measurement.

## 5. Gruppen — `keywords/groups`

The card grid becomes an `AppPrototypeDataTable`, consistent with the other
listings.

**Columns:** Gruppe, Keywords, Ø Position, Δ, Abdeckung
(`rankedCount`/`keywordCount`), Regeln, and a row menu with Bearbeiten and
Löschen. Sortable; rows open the group detail page.

`change` and `rankedCount` are already on `TrackedKeywordGroupDto` and
currently unused by the page. `[groupId].patch.ts` and `[groupId].delete.ts`
already exist, so the row menu is frontend wiring only.

**One backend change:** `listTrackedKeywordGroupDtos`
(`server/services/serp/groups.ts`) returns no rules. It gains them via one
additional query, and `TrackedKeywordGroupDto` gains a rules field. The column
summarizes them ("enthält „schuhe" +2 Regeln"). Without this you cannot
distinguish a rule-driven group from a hand-curated one, which is precisely
what makes the current cards uninformative.

Out of scope: per-group visibility score and top-10 share. Both need
aggregation that does not exist yet and neither is worth it for this pass.

## Backend changes

The redesign is overwhelmingly frontend. Four server-side additions:

1. `bestPositionDate` / `worstPositionDate` on the keyword detail response.
2. Rules on `TrackedKeywordGroupDto` from `listTrackedKeywordGroupDtos`.
3. `groupId` / `groupName` / `groupIsManual` on `KeywordRankingDetail`.
   Found during planning: `TrackedKeywordDto` (the listing DTO) has carried
   these all along, but `KeywordRankingDetail` never did — and the tracking
   panel needs the keyword's group. `getTrackedKeywordDetail` resolves it via
   `group-resolve.ts`, exactly as `listTrackedKeywordDtos` already does.
4. Bulk endpoints for group, target page and active state (see above).

Nothing else — `lastMeasuredAt`, `change`, `rankedCount`, `measuredAt`,
`previousMeasuredAt`, `featureItems` and `rankAbsolute` are all already
returned and merely unused by the current UI.

## Testing

Existing affected specs: `app/pages/project-serp-rankings-list.test.ts`,
`app/pages/project-top-tabs.test.ts`, `app/components/app/SerpSnapshotList.test.ts`.

- Rankings: assert the bottom table and its search are gone; assert KPI strip,
  chart and trend cards survive.
- Keywords: assert the new column set, that no `<select>` renders in a cell,
  that a row click navigates to detail, that the status filter switches between
  active and paused sets, and that the bulk bar appears on selection and issues
  one PATCH per selected row.
- Detail: assert the tracking panel renders and patches, that best/worst carry
  dates, that the clicks series renders, and that absent features are
  collapsed.
- Snapshot: assert the datestamp header, that feature items interleave at their
  positions, that only 10 organic rows render initially, that the jump control
  appears when the own result is outside the window, and that an own subdomain
  is highlighted as own.
- Groups: assert the table replaces the cards, that Δ and coverage render, and
  that the rule summary reflects the new DTO field.

## i18n

New `serp.*` keys for: the status filter, group filter, bulk bar actions and
count, the tracking panel labels, the best/worst date captions, the collapsed
feature count, the snapshot datestamp header, the jump-to-own-result control,
the show-all control, and the group rule summary. German is the primary locale.
