# Annotation Timeline Design

Date: 2026-06-21

## Goal

Add a project-level annotation overview that makes SEO changes reviewable as a
timeline, and make existing chart annotation markers open a view/edit modal.

The page should answer two questions quickly:

- What changed on this date?
- Did the linked keywords and pages improve after the annotation?

## Visual Reference

Approved companion mockup:

![Annotation timeline simplified](../screenshots/annotation-timeline-simplified.png)

The screenshot is the target layout direction, not pixel-perfect production
styling. Production should follow the existing Rankheld app shell, cards,
buttons, table density, and muted work-focused visual language.

## User Experience

Add a new project route:

- `/project/:project/annotations`

Add a project navigation entry:

- Label: `Annotationen`
- Icon: `lucide:message-square-text`
- Group: `Analyse`

The overview uses a compact timeline. Each annotation row shows:

- Date group in the left rail.
- Annotation note/title.
- A short linked-target summary, such as `3 Pages · 4 Keywords`.
- Three primary KPI signals:
  - `Status`
  - `Ø Position`
  - `Wirkung`

Keep the default view scannable. Do not render every linked keyword and page in
every collapsed card. Detailed linked targets appear only after opening a card
or in the modal.

The timeline includes a narrow filter/summary column:

- KPI focus filter:
  - `Wirkung seit Annotation`
  - `Aktueller Ranking-Status`
  - `Nur neue Keywords/Pages`
- Summary counters:
  - Total annotations
  - Positive Wirkung
  - Noch ohne Ranking

Search and filter controls sit in the page header.

## Timeline Details

An expanded annotation card separates linked targets into two sections:

- `Keywords`
- `Pages`

Keyword rows show:

- Keyword text
- Current or post-window average position
- Position change where available
- `kein Ranking` when the keyword has no GSC ranking data in the selected
  evaluation window

Page rows show:

- Page URL
- Click or impression change where available
- Position change where useful
- `kein Ranking` when the page has no GSC ranking data in the selected
  evaluation window

The page should avoid dense KPI grids. Each card gets at most three always
visible KPI tiles. Additional metric details belong in the expanded area or
modal.

## Chart Marker Modal

Existing `PrototypeTrendChart` annotation markers should become clickable entry
points into the same annotation detail/edit experience.

When a marker represents one annotation:

- Open the annotation modal directly.

When a marker represents multiple annotations on the same chart date:

- Open the modal with a compact list of all annotations for that date.
- Selecting a list item loads its details below.
- The first item may be selected by default.

The chart hover tooltip can remain lightweight. It should not carry the full
edit form.

## Modal Behavior

The modal starts in view mode and can switch to edit mode.

View mode shows:

- Date
- Note
- Linked keywords
- Linked pages
- KPI summary for the selected annotation

Edit mode allows changing:

- Date
- Note
- Keyword links
- Page links

The existing chart annotation create form already has usable date, note,
keyword-chip, and page-chip patterns. Reuse or extract that behavior so chart
creation, chart edit, and timeline edit do not drift.

## KPI Semantics

Use a hybrid KPI model:

- Primary signal: event impact, comparing a window after the annotation against
  a window before the annotation.
- Secondary signal: current ranking status, so newly added keywords/pages can
  answer whether they rank today and how well.

Default event window:

- 14 days before annotation date
- 14 days after annotation date

If the annotation is too recent to have a full 14-day post window, calculate
with the available post days and mark the signal as partial in the response.

Position deltas use SEO-positive direction:

- Better ranking position is positive.
- Example: moving from position 12.1 to 5.2 is `+6.9 Pos.`

The `Status` tile should be derived from linked target data:

- `rankt` when at least one linked keyword or page has ranking data in the
  evaluation window.
- `teilweise` when only some linked targets rank.
- `kein Ranking` when none of the linked targets rank.

## Data Source

Reuse existing annotation storage:

- `performance_annotations`
- `performance_annotation_keywords`
- `performance_annotation_pages`

Reuse existing GSC aggregate tables for impact metrics:

- Keyword-level ranking and traffic from `gsc_daily_query` /
  `gsc_daily_query_country`
- Page-level ranking and traffic from `gsc_daily_page` /
  `gsc_daily_page_country`
- Query-page relationships where needed from `gsc_daily_query_page`

No new annotation table is required for this iteration.

## API Design

Keep the existing collection endpoints:

- `GET /api/projects/:cuid/annotations`
- `POST /api/projects/:cuid/annotations`

Add an update endpoint:

- `PUT /api/projects/:cuid/annotations/:annotationCuid`

The update endpoint should:

- Require an authenticated session.
- Resolve the project by route CUID and current user.
- Resolve the annotation by CUID within that project.
- Update date and note.
- Replace keyword and page links atomically.
- Return the normalized annotation payload.

Add a timeline endpoint:

- `GET /api/projects/:cuid/annotations/timeline`

The timeline response should include:

- Normalized annotation fields.
- Keyword link details.
- Page link details.
- Collapsed KPI summary.
- Expanded KPI details for keywords and pages.

Keep chart consumers on the existing lightweight list unless they need timeline
KPI data. This prevents every chart annotation load from doing heavier impact
queries.

## Components

Create a shared annotation modal component:

- `app/components/app/AnnotationDetailModal.vue`

Create shared linked-target chip/input behavior if extracting it keeps the chart
component smaller:

- `app/components/app/AnnotationLinkEditor.vue`

Create the timeline page:

- `app/pages/project/[project]/annotations.vue`

Modify chart behavior:

- `app/components/app/PrototypeTrendChart.vue`

Modify navigation:

- `app/components/app/AppSidebar.vue`

## Error Handling

Timeline load failure:

- Show an empty/error state in the page content area.
- Keep navigation and filters usable.

KPI data gaps:

- Show `kein Ranking` or `nicht genug Daten` rather than zero when absence of
  ranking data is semantically different from a numeric zero.

Update failure:

- Keep the modal open.
- Show one concise German error near the submit controls:
  `Annotation konnte nicht gespeichert werden.`

## Testing

Add focused tests:

- Server tests for annotation update authorization, project ownership,
  validation, link replacement, and normalized response shape.
- Timeline KPI utility tests for before/after windows, partial post-window
  handling, positive position delta direction, and no-ranking targets.
- UI contract tests for the timeline page route rendering date groups, summary
  tiles, collapsed cards, and separated keyword/page details.
- UI contract tests for chart marker clicks opening the annotation modal and
  multi-annotation markers showing the compact annotation list.

No temporary app dev server or Docker container should be started for
verification unless the user has already started it. Use unit and contract tests
for implementation verification.

## Non-goals

- A separate measures/workflow board.
- A new annotation data model.
- Full attribution modelling beyond before/after GSC comparison windows.
- Pixel-perfect reproduction of the companion mockup.
