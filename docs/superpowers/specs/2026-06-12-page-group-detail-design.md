# Page Group Detail Design

## Goal

Make the page group detail route feel like a dedicated analytics detail page,
matching the keyword group detail page structure while keeping page-specific
language and metrics.

## User Experience

The page should use the standalone detail layout from keyword groups:

- Breadcrumbs: `Performance > Seiten > Seitengruppen > {name}`.
- Back link to the page-group list.
- Date range and country filters in the header.
- Two KPI rows in one grid:
  - Performance: clicks, impressions, CTR, average position.
  - Coverage: pages, best position, top 3 pages, top 10 pages.
- A trend chart below the KPI grid with selectable performance metrics.
- A right-side `Gruppen-Info` panel with page count, rules, best page,
  edit action, and delete action.
- A lower table titled `Seiten in dieser Gruppe`.

## Data Shape

Extend the page group detail API response to mirror the keyword group detail
response:

- `trend`: daily page-group trend points.
- `deltas`: clicks, impressions, CTR, and position comparison values.
- `coverage`: page count, best position, top 3 count, top 10 count, and deltas.
- `pages`: existing page rows.
- `bestPage`: best page row.
- `lastDate`: last trend date.

The existing `group` summary remains for list compatibility.

## Server Behavior

Page group detail should calculate aggregate metrics from the matched canonical
page rows and comparison-window rows. It must coerce SQL aggregate values to
numbers before summing, because PostgreSQL aggregate results can arrive as
strings through the driver.

## UI Behavior

The page group detail Vue page should reuse the keyword group detail patterns:

- `AppMetricCard` with selectable performance metrics.
- `AppPrototypeTrendChart` for `trend`.
- Modal `AppPageGroupForm` edit flow.
- Inline delete confirmation in the info panel.
- Existing `AppPrototypeDataTable` for pages.

## Tests

Add focused tests for page-group detail aggregation:

- String SQL values do not concatenate in summary metrics.
- Detail output includes trend, deltas, coverage, and best page.

Keep existing project-pages and page-detail regression tests passing.
