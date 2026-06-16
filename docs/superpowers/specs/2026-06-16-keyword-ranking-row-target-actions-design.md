# Keyword Ranking Row Target Actions Design

## Goal

Make the ranking pages table on the keyword detail page more useful by removing
the vague per-row `Status` column and replacing it with explicit target-page
actions.

The user should be able to understand which pages rank for the query, identify
the current target page, set another ranking page as the target page, or remove
the target page without leaving the table.

## User Experience

In `Seiten, die für diese Suchanfrage ranken`, remove the `Status` column.
`Aktiv` does not add meaning because every row in this table already represents
a page that ranks in the active filter window.

Keep the target status summary in the card header:

- `Keine Zielseite festgelegt`
- `Zielseite rankt aktuell nicht`
- `Eine andere Seite rankt vor der Zielseite`
- `Zielseite ist beste rankende Seite`

Mark the current target page directly in the `Seite` cell with a subtle
`Zielseite` badge after the URL. Do not label non-target rows as unwanted or
incorrect.

Add a narrow action column at the right edge of the table. Each row shows a
three-dots menu button.

The menu contains one contextual action:

- For a row that is not the current target page: `Als Zielseite setzen`.
- For the row that is the current target page: `Zielseite entfernen`.

After either action succeeds, refresh the keyword detail data and the query list
data so the table badge, header summary, info panel, and list-level target
status stay consistent.

## Data Model

Reuse the existing `keyword_queries.target_page_id` and
`keyword_queries.target_page_url` fields.

Setting a target page keeps the current behavior:

- Set `target_page_id` to the selected project page ID.
- Set `target_page_url` to `null`.
- Update `updated_at`.

Removing a target page clears the manual target:

- Set `target_page_id` to `null`.
- Set `target_page_url` to `null`.
- Update `updated_at`.

No new table or status value is required.

## Server Behavior

Keep the existing target-page assignment path for setting a target page, and add
a focused clear path for removing a target page from one keyword query.

The clear endpoint should:

- Require an authenticated session.
- Resolve the project by route CUID and current user.
- Resolve the keyword query by query CUID first, with normalized query text as a
  fallback where the existing detail routes already support it.
- Reject synthetic unassigned keywords.
- Clear `keyword_queries.target_page_id`, `keyword_queries.target_page_url`,
  and update `updated_at`.
- Return the updated keyword query target data and current target status.

After clearing, target status is `unset` because no target page is stored.

The clear operation should use the same ownership-preserving error behavior as
the existing set operation:

- `401` when no authenticated user is available.
- `404` when the project does not exist or is not owned by the caller.
- `404` when the keyword query does not exist in the project.
- `400` when attempting to clear a target page for a synthetic unassigned
  keyword.

## Components and Data Flow

Keep the implementation boundaries small:

- The server target-page utility owns both setting and clearing target pages.
- The HTTP handlers call the utility instead of duplicating project, keyword,
  and ownership validation.
- The keyword detail Vue page owns the row action menu state and save/remove
  pending state.
- The table row data should expose enough metadata to render a target badge and
  row action without overloading display-only string fields.

The ranking table should remain a neutral scan view:

- The `Seite` column shows URL plus optional `Zielseite` badge.
- Metric columns remain unchanged.
- The action column is unlabeled or uses an accessible label only.
- The card header remains the place where the target status is interpreted.

## Error Handling

If setting or clearing a target page fails, keep the user on the current page
and show a concise error near the target-page controls or row action context.

Use one generic German error copy for this iteration:

- `Zielseite konnte nicht aktualisiert werden.`

The action menu should close only after a successful mutation. Pending actions
should prevent duplicate submits.

## Testing

Add focused coverage:

- Server utility tests for clearing an existing target page and returning
  `unset`.
- HTTP endpoint tests for clearing, rejecting missing projects, rejecting
  missing keywords, and rejecting synthetic unassigned keywords.
- UI contract tests proving the keyword detail table no longer renders the
  `Status` column or `Aktiv` row status.
- UI contract tests proving the detail table still renders the target status
  summary, the `Zielseite` row badge, and contextual row actions for setting and
  removing the target page.

No temporary app dev server or Docker container should be started for
implementation verification. Unit and contract tests are sufficient unless the
user has already started the application services.
