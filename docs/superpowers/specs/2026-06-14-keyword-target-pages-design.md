# Keyword Target Pages Design

## Goal

Let users define the intended target page for a keyword query and surface when
the current ranking page does not match that intent. The feature should help
identify cannibalization and unwanted ranking without using harsh per-row
labels.

## User Experience

The keyword detail page is the primary place to maintain the target page:

- In `Suchanfragen-Info`, `Ziel-Seite` becomes an editable expectation.
- When no target page is set, show `Nicht festgelegt` and a
  `Zielseite festlegen` action.
- When a target page is set, show the page URL and an `Ändern` action.
- The action opens a compact page picker over all known project pages, with URL
  search.
- The current target page is highlighted in the picker.

The ranking pages table remains neutral:

- Keep the existing page rows and status language.
- Mark only the row that matches the target page with a subtle `Zielseite`
  badge.
- Do not label other rows as unwanted or additional.

Show the mismatch as a summary signal near the detail table or info panel:

- `Zielseite rankt aktuell nicht`
- `Eine andere Seite rankt vor der Zielseite`
- `Zielseite ist beste rankende Seite`

The query list remains a scan view:

- Keep the existing `Ziel-Seite` column visible.
- Add a compact target status signal:
  - `Nicht gesetzt`: no target page is stored.
  - `OK`: the target page is the best ranking page in the active filter window.
  - `Abweichung`: a target page is set, but another page ranks best or the
    target page does not rank in the active filter window.

## Data Model

Reuse the existing `keyword_queries.target_page_id` and
`keyword_queries.target_page_url` columns. New manual assignments from the UI
and MCP use `target_page_id`, because the user chooses from known project pages.

When a known page is selected:

- Set `target_page_id` to the selected project page ID.
- Set `target_page_url` to `null`.

No new table is required for this iteration.

## Server Behavior

Add a focused write path for setting the target page of one keyword query.

The API endpoint should:

- Require an authenticated session.
- Resolve the project by route CUID and current user.
- Resolve the keyword query by query CUID first, with normalized query text as a
  fallback where existing detail routes already support it.
- Reject synthetic unassigned keywords for target-page assignment.
- Resolve the target page by CUID and require it to belong to the same project.
- Update only `keyword_queries.target_page_id`, `target_page_url`, and
  `updated_at`.
- Return the updated target page and current target status.

The target status should be calculated server-side from the active filter
window:

- `unset`: no target page exists.
- `ok`: the target page is the best ranking page.
- `mismatch`: a target page exists, but another page is best or the target page
  does not rank.

The query list endpoint should include this status for each row so the UI does
not need per-keyword detail requests.

## MCP Tool

Add a Rankheld MCP write tool for the same assignment workflow:

- Tool name: `rankheld_set_keyword_target_page`
- Required scope: new `rankheld:keyword:write`
- Input:
  - `project_cuid`
  - `keyword_query` or `keyword_query_cuid`
  - `target_page_cuid`
- Output:
  - keyword query identity and text
  - selected target page CUID and URL
  - current target status

The handler should use the same ownership, keyword, and page validation as the
HTTP write path. The new scope must be added to MCP metadata, OAuth scope
support, tool registration, scope tests, and handler wiring.

## Error Handling

Use standard ownership-preserving errors:

- `401` when no authenticated user or MCP bearer token is available.
- `404` when the project does not exist or is not owned by the caller.
- `404` when the keyword query does not exist in the project.
- `404` when the target page does not exist in the same project.
- `400` when attempting to set a target page for a synthetic unassigned keyword.
- `400` when the request omits both keyword identifiers or omits the target page.

## Components and Data Flow

The implementation should keep boundaries small:

- A server utility handles target page assignment and target status calculation.
- The HTTP endpoint and MCP handler call that utility instead of duplicating
  validation logic.
- The keyword detail Vue page owns the page-picker state and refreshes its
  detail data after a successful save.
- The query list Vue page only renders status values returned by the server.

## Tests

Add focused coverage:

- Server utility tests for target status: unset, target page best, another page
  best, and target page not ranking.
- HTTP endpoint tests for setting, changing, rejecting foreign pages, rejecting
  missing keywords, and rejecting unassigned synthetic keywords.
- Query list shape tests proving the list returns target status without
  per-keyword detail requests.
- UI tests or file-contract tests for the target page action, list status
  rendering, and neutral detail-table badge language.
- MCP tests for tool registration, new scope enforcement, handler validation,
  and successful assignment.

No temporary dev server should be started by the implementation workflow. Verify
against already running services or with targeted unit tests.
