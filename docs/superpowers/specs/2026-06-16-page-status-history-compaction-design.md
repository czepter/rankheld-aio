# Page status history compaction

Date: 2026-06-16
Status: Proposed

## Problem

The page detail sidebar currently renders every status check event in the
`Status-Checks` card. This creates a long list of repeated entries such as
`HTTP 0` and `Nicht verfügbar`, which does not help users understand whether a
page's status actually changed.

The current presentation also makes `HTTP 0` look like a website HTTP status,
even though it represents a technical check failure such as a Browserless or
rendering failure.

## Goal

Replace the raw status event list with a compact status change timeline:

1. Show only meaningful visible status changes.
2. Collapse directly repeated checks with the same visible state.
3. Show how much was collapsed, for example `2 Änderungen aus 14 Checks`.
4. Treat `HTTP 0` as a technical check failure, not as a website status.
5. Do not repeat the page URL in each status history row.

## Non-goals

- Do not change the page detail API response shape.
- Do not delete raw status events.
- Do not redesign the separate redirect card.
- Do not start or require dev servers for this change.

## User experience

The card title changes from `Status-Checks` to `Status-Verlauf`.

The header displays the number of visible changes and the total raw checks, for
example:

```text
2 Änderungen aus 14 Checks
```

Each visible row shows:

- The timestamp of the newest check in that collapsed state.
- A badge for the visible state, such as `HTTP 200` or `Rendering-Fehler`.
- A short summary when checks were collapsed, such as
  `8 gleiche Website-Checks ausgeblendet`.

The row does not show `finalUrl` or the page URL. The page detail view already
provides the page URL context, and redirect targets belong in the existing
`Weiterleitungen` card.

## Status classification

Before rendering, each raw status event is classified into one visible state:

- `website-status`: the event has a normal website HTTP status.
- `technical-error`: the event represents a check or rendering infrastructure
  failure.

`statusCode === 0` is always classified as `technical-error` and must not render
as `HTTP 0`.

If the event's `errorMessage` or surrounding data indicates Browserless,
rendering, or crawler infrastructure failure, the visible label is
`Rendering-Fehler`. Otherwise the fallback label is `Check-Fehler`.

Normal website HTTP codes keep their existing labels and badge colors, for
example `HTTP 200`, `HTTP 404`, or `Nicht verfügbar` when no status exists and
no technical error can be inferred.

## Data flow

The API continues to return `pageStatus.statusHistory` unchanged.

The page detail view adds a small computed normalization layer:

```text
pageStatus.statusHistory
  -> classify each event
  -> collapse adjacent events with the same visible state
  -> statusTimeline for the template
```

The template renders `statusTimeline` instead of raw `statusHistory`.

Collapsing is adjacent-only. If a page moves from `HTTP 200` to
`Rendering-Fehler` and later back to `HTTP 200`, that produces three visible
timeline rows, because the state changed twice.

## Error handling

Legacy events with `statusCode === 0` are displayed as technical failures even
if their original stored status value remains unchanged.

The UI should not hide technical failures entirely. They remain visible in the
change timeline so users can see that the checker had a problem, but the label
must make clear that the website did not return `HTTP 0`.

Raw event details remain available in the API for future debugging features, but
the compact card does not add a full raw-history drawer in this change.

## Testing

Add focused tests for the timeline normalization logic:

- Repeated identical website statuses collapse into one visible row.
- Repeated `statusCode === 0` events collapse into one `Rendering-Fehler` or
  `Check-Fehler` row.
- A sequence of `HTTP 200`, `statusCode === 0`, `HTTP 200` renders three visible
  rows.
- The header count uses visible rows and total raw checks.
- The status timeline output does not expose `finalUrl` for row rendering.

If the normalization stays in the page component, cover it with the existing
page-level UI test style. If extraction is needed to make it testable, move it
to a small local helper with no API dependencies.

## Acceptance criteria

- The sidebar no longer renders one row per raw status check.
- Repeated unchanged checks are summarized.
- `HTTP 0` no longer appears in the UI.
- Browserless or rendering failures are labeled as technical errors.
- Status timeline rows do not repeat the page URL or final URL.
- Redirect target display remains isolated to the `Weiterleitungen` card.
