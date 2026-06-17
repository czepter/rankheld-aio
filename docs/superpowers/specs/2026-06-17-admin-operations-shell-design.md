# Admin Operations Shell Design

## Context

The current admin area uses `app/layouts/admin.vue` with the public
`LayoutHeader` and a small dedicated `AdminSidebar`. This makes `/admin` feel
attached to the marketing/public shell instead of behaving like an internal
operations tool. It also leaves mobile admin navigation weak because the admin
sidebar is hidden on smaller viewports.

The goal is to make the admin area feel like a control plane while keeping the
existing admin routes, API calls, permissions, and data behavior intact.

## Goals

- Replace the public-site shell on `/admin` with a dedicated admin shell.
- Make admin navigation available on desktop and mobile.
- Give admin pages consistent operational framing: title, short description,
  status or primary action area, and content below.
- Improve the worker logs page as the most operational admin surface.
- Preserve current route structure and admin middleware behavior.

## Non-Goals

- No backend API changes.
- No role or permission model changes.
- No redesign of all tables or form internals beyond shell/header alignment.
- No new admin features such as global search, audit analytics, or RBAC.

## Proposed Architecture

### Admin Layout

Update `app/layouts/admin.vue` to own the full admin frame:

- A sticky admin topbar at the top of the viewport.
- A desktop sidebar below the topbar, matching the logged-in app shell rhythm.
- A mobile navigation entry point, likely a drawer or sheet, exposed from the
  topbar.
- A main content region with stable padding and a maximum width only where it
  improves readability. Operational tables may keep full available width.

The layout must not render `LayoutHeader`; admin pages should no longer show the
public navigation items such as start page and about page.

### Admin Topbar

Add `app/components/admin/AdminTopbar.vue`.

Responsibilities:

- Show an admin/control-plane identity as the first-viewport signal.
- Provide a path back to the main application, preferably dashboard or current
  app home.
- Keep existing utility controls where practical: theme, language, and user
  account/sign-out access.
- Expose mobile admin navigation via an icon button and sheet.

The topbar should be compact and utilitarian. It should not behave like a
marketing header.

### Admin Sidebar

Evolve `app/components/admin/AdminSidebar.vue`.

Responsibilities:

- Keep existing admin destinations:
  - Overview
  - Users
  - Worker logs
  - Settings
- Use active states consistent with `AppSidebar`: left accent, muted inactive
  states, compact row height, and predictable icons.
- Support rendering in both desktop sidebar and mobile drawer contexts.
- Group navigation under an operations/control-plane label.

### Page Framing

Admin pages keep their current data fetching and business logic. Template
changes should focus on consistent structure:

- Page header with title and short description.
- Optional right-aligned action or status area.
- Content sections below with restrained spacing.

Initial page-specific treatment:

- Overview: keep current stats, align spacing and shell context.
- Users: keep search/table/pagination behavior, make search responsive in the
  header.
- Worker logs: keep schedules, filters, live status, refresh, and log table, but
  make status and actions read as a coherent operations surface.
- Settings: align with the same header/content rhythm.

## Data Flow

No data flow changes are required.

- Admin route middleware remains `middleware: "admin"`.
- Existing `useFetch` calls continue to target the same `/api/admin/*`
  endpoints.
- Existing SSE behavior on worker logs remains unchanged.
- Existing i18n keys should be reused where possible. Add only small labels for
  new shell text if needed.

## Error Handling

No new backend error states are introduced.

The shell should avoid hiding existing page-level errors or loading states. The
worker logs page should preserve its current live connection status behavior and
make that status easier to scan in the page header or near the logs controls.

## Responsive Behavior

- Desktop: topbar plus persistent left sidebar.
- Tablet/mobile: topbar remains; admin navigation is reachable through a menu
  or sheet.
- Content must not overlap or become inaccessible at narrow widths.
- Tables that require width may keep horizontal overflow containers.

## Testing

Add or adjust focused tests for the admin shell:

- `app/layouts/admin.vue` no longer renders `LayoutHeader`.
- The admin layout renders the dedicated admin topbar and sidebar components.
- `AdminSidebar` still contains all current admin routes.
- Mobile navigation entry exists in the admin shell.

Run targeted tests for admin shell coverage. Run typecheck and lint if feasible
without starting application services.

## Rollout

This is a frontend-only change. It can ship behind the existing admin route
protection without migration steps.
