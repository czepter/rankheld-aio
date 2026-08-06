# Keyword Detail Page Redesign

Date: 2026-08-04
Branch: `feat/serp-ui-overhaul` (continues the 2026-08-03 SERP tracking redesign)

## Problem

The keyword detail page is five containers with no hierarchy. Nothing on it
answers the question a user came with.

**Tracking configuration sits in the middle of the page.** The layout reads
analysis → settings → analysis. The panel was placed there by the previous
redesign as a deliberately transitional position; it was never moved.

**The chart is wrapped in a second card.** `PrototypeTrendChart.vue:1000` is
already `<div class="prototype-card">`; `[keyword].vue` wraps it in another
`prototype-card p-4`. The rankings page does not. Same component, two
treatments, visible double border.

**The chart header displays a hardcoded mockup date.**
`PrototypeTrendChart.vue:86` defaults `dateRangeLabel` to
`"1. Mrz - 28. Mai 2025"` — a prototype placeholder. The detail page never
passes the real label, so the header shows a fabricated range while the axis
below shows real dates a year apart. The previous plan fixed exactly this on
the rankings page and asserted it in a test; nobody checked the sibling page.

**The snapshot dates itself by when it was fetched, not which day it
represents.** The header renders "SERP am 2. Aug. · Veränderung ggü. 2. Aug."
— the same date twice.

`buildSnapshotFromRanking` sets `measuredAt` and `previousMeasuredAt` from
`fetchedAt`. But `upsertRanking` conflicts on `(serpKeywordId, date)` and its
`set:` block includes `fetchedAt: new Date()`, so **any re-measurement or
reprocess of an older day stamps that row with today**. Two rows for two
different days can therefore carry the same `fetchedAt` and render as the
same date. `serp-ranking.repo.ts:45-47` already warns that bumping
`fetchedAt` "would corrupt `measuredAt`".

`date` is unique per keyword per day by construction and is the semantic
answer to "SERP am …". The fix is to render `date`, not `fetchedAt`.

> Corrected during planning. The first draft of this spec blamed
> `listRecentBySerpKeywordId(id, 2)` for returning the last two _rows_
> instead of the last two _days_. That diagnosis was wrong: the unique
> constraint on `(serpKeywordId, date)` makes one row per day impossible to
> violate, so the two rows always are two distinct days. The dates shown
> were wrong, not the rows selected.

**The Realitäts-Check card has no job.** Its title promises an
interpretation that was deleted for being methodology narration. What remains
is two numbers from incompatible measurement systems and a subtraction
labelled "Differenz", whose sign carries no stated direction.

**The KPI strip says one thing four times.** Aktuelle Position, Beste,
Schlechteste, Ø — four cards, one dimension. Nothing about competitors,
movement, search volume, or SERP composition.

**The SERP renders six of the twelve fields it stores.** `SerpSnapshotList`
reads `rank`, `title`, `url`, `domain`, `breadcrumb`, `description`. Stored
and never rendered: `links` (sitelinks — drives only a feature flag),
`highlighted` (the query terms Google bolds), `isFeaturedSnippet`,
`rankAbsolute`. Feature blocks render as a bare type label with no content.

**Competitors are a first-class concept the page ignores.** The project has
tracked competitors (domain + label, with `avgPosition`, `coverage`,
`visibility`, `overlap`) and suggested ones (frequency-ranked, filtered
through `AGGREGATOR_DOMAIN_BLOCKLIST`). The detail page renders every SERP
row identically — a tracked main competitor appears as an anonymous line. And
the page where you _discover_ competitors offers no way to start tracking one.

**The own result is invisible.** At rank 18, the default view shows 1–10.

## Layout

Two stages.

**Stage 1 — full width, two panes.** Rank and delta on the left (~210px),
the trend chart on the right. A time series needs width; a rank number does
not. The chart carries the own-domain line plus a dashed line for the
selected competitor.

**Stage 2 — two columns.** SERP as the main column, context rail on the
right (~290px). The rail holds competitors on this SERP, movement, and
feature ownership.

The KPI strip sits between the header bar and stage 1.

Configuration leaves the page body entirely: a `⚙ Tracking` button in the
header opens the existing `KeywordTrackingPanel` in a dialog.

## 1. KPI strip — eight cards, 4×2

Same grid as the rankings strip. Cards toggle their metric into the chart,
matching the rankings page's existing interaction.

| Card                        | Answers                                | Source                                            |
| --------------------------- | -------------------------------------- | ------------------------------------------------- |
| Aktuelle Position           | Where am I now, did it move            | `position`, `change`                              |
| Ø Position                  | Is the current value an outlier        | `avgPosition`, `avgPositionDelta`                 |
| Beste / Schlechteste        | What is achievable, how deep did it go | `bestPosition(Date)`, `worstPosition(Date)`       |
| Spannweite                  | Can I trust the average                | derived from best/worst                           |
| Competitors auf dieser SERP | Which of mine are here, and where      | **new** — `tracked_competitor` × `snapshot.items` |
| SERP-Bewegung               | Is this SERP moving or frozen          | **new** — `previousItems` vs `items`              |
| Suchvolumen                 | Is this keyword worth the effort       | `searchVolume`, `gscClicks`                       |
| SERP-Features               | How much space goes to non-organic     | `features`, `featureOwnership`                    |

Beste and Schlechteste merge onto one card — it is one span, not two values.
Spannweite carries a small distribution bar: a 30-place swing is the warning
that "Ø 14,2" means little.

Only two cards need new computation. Both consume data already loaded.

The Realitäts-Check card is deleted. GSC Ø-Position becomes a secondary line
under the rank in stage 1, where it sits beside the real rank and needs no
explanation. `gscComparisonTitle` and the card markup go.

## 2. SERP rendering

Render what is already stored, in Google's own shape:

- **Favicon** — derived from `domain`, no new field.
- **Site name and breadcrumb path** — `domain`, `breadcrumb`.
- **Title** in link colour, **snippet** below.
- **`highlighted` terms bolded** inside the snippet. Google bolds matched
  query terms; the array is captured on every row and has never been read.
- **`links` rendered as sitelinks** in a two-column list under the result.
  Currently they only set the `sitelinks` feature flag.
- **`isFeaturedSnippet`** renders as its own block rather than a normal row.

Feature blocks carry content instead of a type label:

- **AI Overview** — its text and citation chips, with an explicit "du nicht
  zitiert" when the own domain is absent from the citations.
- **Local Pack** — its entries.
- **Ähnliche Fragen** — the questions.

Ownership per feature comes from the existing `featureOwnership`.

The own row keeps its highlight and stays reachable: it remains visible when
outside the default window, via the jump control built in the previous plan.

## 3. Competitors

Three connections, none of which exist today.

**Erkennen.** A tracked competitor's row is marked in the SERP — coloured
rule, its `label` as a chip. `tracked_competitor` has carried `domain` and
`label` all along; the detail page never queries them.

**Einordnen.** The rail lists tracked competitors present on this SERP with
their position here against their project-wide `avgPosition`, and the gap to
the own rank ("hier 16 vor dir"). A tracked competitor _absent_ from this
SERP is listed greyed — also information. The chart gains a dashed line for
the selected competitor, so the day they passed you is visible rather than
merely the fact that they are ahead.

**Aufnehmen.** A `+ verfolgen` action on unowned rows above the own result,
and in a rail section listing them. Domains on
`AGGREGATOR_DOMAIN_BLOCKLIST` render disabled rather than actionable — the
suggestion endpoint already filters them.

## 4. Defect fixes

These are defects, not design changes, and are fixed regardless of the rest:

1. **Hardcoded chart label.** Pass a real `date-range-label` from the detail
   page, as the rankings page does. Consider removing the misleading default
   from `PrototypeTrendChart.vue:86` so the next omission fails loudly
   instead of rendering a fake date.
2. **Double card border.** Drop the wrapping `prototype-card p-4`.
3. **Snapshot dates.** `buildSnapshotFromRanking` must source `measuredAt`
   and `previousMeasuredAt` from the row's `date` column rather than
   `fetchedAt`. `date` is unique per day; `fetchedAt` is rewritten to `now`
   by every upsert, so a reprocessed row reports today's date for an older
   SERP.

## Backend changes

1. Competitors present on a keyword's SERP — a join of `tracked_competitor`
   against the snapshot's items, returning domain, label, position here, and
   project-wide `avgPosition`.
2. SERP movement counts (entered / left) from `previousItems` vs `items`.
3. `getTrackedKeywordSnapshot` selects the previous _day_, not the previous
   row.

Everything else is already returned and merely unrendered.

## Out of scope

- Sweeping the ~14 orphaned i18n keys the previous plan left; one existing
  test pins five of them and it needs its own pass.
- A group "Bearbeiten" affordance (a separate spec-to-plan gap).
- Competitor benchmarking in the _rankings_ page KPI strip — explored and set
  aside during design as a separate concern.

## Copy constraint

Labels and data only. No copy explaining how a metric is computed, what a
SERP feature is, or what the user should conclude. This holds for every new
string, including the competitor and feature-block labels. Where a state
needs naming ("du nicht zitiert", "hier nicht in Top 20"), name the state —
do not explain it.

## Suggested phasing

The work splits into four independently shippable pieces, in this order:

1. **Defects** — the three fixes above. Small, and two are user-visible lies.
2. **Layout and KPI strip** — two-stage layout, eight cards, tracking to a
   dialog, Realitäts-Check dissolved.
3. **Rich SERP rendering** — sitelinks, highlighted terms, featured snippet,
   feature-block content.
4. **Competitors** — the three connections, plus the backend join.

Each produces a working page on its own. Phase 4 carries the only
non-trivial new query.
