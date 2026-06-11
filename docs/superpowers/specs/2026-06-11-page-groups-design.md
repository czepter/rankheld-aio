# Page Groups Design

## Goal

Add user-defined groups for project pages, equivalent in shape to keyword groups, but scoped to canonical page rows. A page group lets users define rules against a page's canonical URL or title and then view aggregated performance metrics for all matching pages.

## Scope

- Add a dedicated page-group domain instead of generalizing keyword groups.
- Match only canonical page rows after existing page aggregation has resolved URL variants, canonical URLs, and slash/query variants.
- Support `contains`, `starts_with`, `ends_with`, and `exact` match modes.
- Support `url` and `title` rule fields.
- Reuse the existing keyword-group rule-tree semantics where practical: AND/OR groups, optional NOT, normalized terms, capped matching, and API DTO structure.
- Provide create, update, delete, list, and detail APIs for page groups.
- Add UI for listing, creating, editing, and opening page groups.

## Non-Goals

- Matching against every discovered URL variant of a canonical page.
- Regex matching or database `LIKE` rules over hypertables.
- Automatic page-group suggestions.
- Reworking keyword groups into a generic group model.

## Data Model

Create `page_groups`:

- `id`, `cuid`, timestamps
- `project_id` referencing `projects`
- `name`
- unique index on `(project_id, name)`
- index on `project_id`

Create `page_group_rules`:

- `id`, `cuid`, timestamps
- `group_id` referencing `page_groups`
- `field`: `url` or `title`
- `mode`: `contains`, `starts_with`, `ends_with`, `exact`, or internal `expr`
- `term`
- `normalized_term`
- unique index on `(group_id, field, mode, normalized_term)`
- index on `group_id`

The `expr` row stores a serialized rule tree, mirroring keyword groups. Leaf nodes include `field`, `mode`, `term`, `normalizedTerm`, and optional `not`.

## Matching

Add a shared matcher module for page groups. It normalizes URL and title text with a lightweight string normalizer compatible with user-visible matching:

- trim whitespace
- lowercase
- collapse internal whitespace

For each canonical page row, the matcher evaluates each rule against the selected field:

- `url`: canonical `ProjectPageRow.url`
- `title`: canonical `ProjectPageRow.title`, or an empty string when no title is known

Empty terms never match. Empty titles only match when a later explicit operator for missing titles exists; that operator is out of scope for this change.

## Server Flow

List/detail endpoints load page groups and rules for the owned project, load canonical page identities and GSC page metrics using the existing project-pages aggregation path, then match in JavaScript against the canonical page rows. Only matched canonical page URLs are aggregated into group summaries/detail tables.

This keeps hypertable reads bounded and avoids applying arbitrary text predicates to time-series tables.

Group summary fields:

- id
- name
- rule count
- matched page count
- capped flag
- clicks
- impressions
- CTR
- average position
- position change when available
- rules and rule tree for rendering/editing

Detail fields:

- group summary
- matching page rows
- best page when available

Trend charts are not part of the first implementation. The detail view can add them later from daily canonical page rows once the list/detail CRUD and aggregate metrics are stable.

## UI

Add page-group management near the existing performance navigation:

- Keep existing `Gruppen` for keyword groups unchanged.
- Add a separate page-groups route under the project, for example `/project/:project/pages/groups`, reachable from the Pages area.
- Provide a form like `KeywordGroupForm`, but each leaf rule has a field selector: `URL` or `Titel`.
- Preview match count against the canonical pages already loaded for the current project and filters.
- Detail view shows aggregate metrics and a table of matching canonical pages linking to existing page detail routes.

## Error Handling

- Invalid rule fields or modes are rejected with 400.
- Empty or duplicate normalized rules are dropped during normalization.
- A submitted group with no usable rules is rejected.
- Missing groups return 404.
- Unauthorized projects keep the existing 401/404 behavior.

## Testing

- Shared matcher tests for URL and title fields, modes, NOT, AND/OR, empty terms, missing titles, and cap behavior.
- Server normalization tests for field validation and expression serialization.
- Project page-group utility tests for canonical-only matching and aggregate metrics.
- API tests for create, update, delete, list, and detail authorization shape where existing project API test helpers make that practical.
- Focused UI/component tests if existing test patterns support the form without requiring a running dev server.
