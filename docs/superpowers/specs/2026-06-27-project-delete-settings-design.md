# Project Delete Settings Design

## Goal

Add a project deletion section to the project settings overview. The action deletes the whole Rankheld project for the authenticated owner, including project-scoped data, and returns the user to the dashboard.

## Scope

- Add a destructive "Projekt löschen" section to `app/pages/project/[project]/settings/index.vue`.
- Add a confirmation dialog before deletion.
- Require typing the current project cuid before the destructive button is enabled.
- Add an authenticated `DELETE /api/projects/[cuid]` endpoint.
- Redirect to `/dashboard` after successful deletion.
- Show an inline error if deletion fails.

Out of scope:

- No separate delete settings subpage.
- No changes to the existing GSC connection deletion flow in `settings/syncs`.
- No dev server startup.

## User Experience

The settings overview keeps the existing Syncs card. Below it, a visually separate Danger-Zone section explains that deleting the project removes the property, imported Search Console data, groups, pages, annotations, and settings.

Clicking "Projekt löschen" opens a modal dialog. The dialog repeats the destructive impact, shows the current project cuid from the route, and requires the user to type that cuid into a confirmation input. It offers "Abbrechen" plus a destructive "Projekt löschen" button. The destructive button stays disabled until the input exactly matches the current project cuid. While the request is pending, the destructive button shows loading state and the cancel action is disabled.

On success, the user is sent to the dashboard. On failure, the dialog remains open and shows a concise German error.

## Backend Behavior

Create `server/api/projects/[cuid]/index.delete.ts`. The handler:

- Requires an authenticated session.
- Reads the project cuid from route params.
- Loads only a project whose `cuid` matches and whose `user_id` belongs to the session user.
- Collects any linked `gsc_connection_id` values before deleting the project.
- Deletes the project row in a database transaction.
- After the project cascade removes `project_gsc_properties`, deletes only collected `gsc_connections` that belong to the session user and have no remaining `project_gsc_properties` references.
- Keeps shared GSC connections when another project still references them.
- Returns `{ deleted: true, deletedConnections: number }` when a row was deleted.
- Returns 404 when no owned project matched, without revealing whether another user's project exists for the cuid.

Existing database cascades remove project-scoped rows such as GSC properties, sync jobs, sync events, pages, groups, keyword queries, annotations, and CWV data. Existing audit-style tables that use `ON DELETE SET NULL` retain historical records without a live project reference.

The endpoint remains synchronous for this iteration. If the database delete fails or times out, the API returns an error and the UI must not redirect. Async deletion can be considered later if production data volume makes synchronous cascades unreliable.

## Testing

Use TDD:

- Add page coverage using the existing source-test pattern that requires the settings overview to contain the project delete section, confirmation dialog state, exact-cuid confirmation guard, DELETE fetch call, and dashboard redirect.
- Add an API handler test for owned project deletion.
- Add an API handler test for unauthenticated access.
- Add an API handler test for no matching owned project returning 404 without an existence leak.
- Add API or utility tests proving orphaned GSC connections are deleted and shared GSC connections are retained.

Run the targeted Vitest files first, then a broader relevant test command if time permits.
