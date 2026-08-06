# Annotation Timeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the annotation timeline page, chart marker view/edit modal, update API, and compact keyword/page KPI summaries described in the approved design.

**Architecture:** Keep persisted annotations in the existing `performance_annotations` tables. Put shared annotation normalization, update, and timeline KPI calculations in a focused server utility so the API routes stay small. Use one reusable modal and link editor component for timeline and chart interactions.

**Tech Stack:** Nuxt 4, Vue 3, Nitro API routes, Drizzle ORM, PostgreSQL GSC aggregate tables, Vitest, shadcn-vue primitives already present in the app.

---

### Task 1: Server Annotation Utilities and Update API

**Files:**

- Create: `server/utils/project-performance-annotations.ts`
- Create: `server/utils/__tests__/project-performance-annotations.test.ts`
- Create: `server/api/projects/[cuid]/annotations/[annotationCuid].put.ts`
- Modify: `server/api/projects/[cuid]/annotations.get.ts`
- Modify: `server/api/projects/[cuid]/annotations.post.ts`

- [ ] **Step 1: Write failing utility tests**

Add tests for `normalizeAnnotationLinks`, `calculatePositionDelta`, `summarizeAnnotationStatus`, and `buildAnnotationResponse`.

Run: `rtk pnpm test server/utils/__tests__/project-performance-annotations.test.ts`

Expected: fail because `#server/utils/project-performance-annotations` does not exist.

- [ ] **Step 2: Implement utility**

Implement:

- `normalizeAnnotationLinks(value: string[]): string[]`
- `calculatePositionDelta(before: number | null, after: number | null): number | null`
- `summarizeAnnotationStatus(totalTargets: number, rankingTargets: number): "rankt" | "teilweise" | "kein Ranking"`
- `buildAnnotationResponse(row, keywords, pages)`
- `loadProjectForUser(projectCuid, userId)`
- `loadProjectAnnotations(projectId, filters?)`
- `updateProjectAnnotationForUser(args)`

Run the utility test again and expect pass.

- [ ] **Step 3: Add PUT endpoint**

Add `PUT /api/projects/:cuid/annotations/:annotationCuid` using `updateProjectAnnotationForUser`.

Run: `rtk pnpm test server/utils/__tests__/project-performance-annotations.test.ts`

Expected: pass.

- [ ] **Step 4: Refactor GET/POST routes**

Reuse `loadProjectForUser`, `loadProjectAnnotations`, `normalizeAnnotationLinks`, and `buildAnnotationResponse` without changing response shape.

Run: `rtk pnpm test app/pages/project-performance-actions.test.ts app/utils/__tests__/project-performance-chart.test.ts`

Expected: pass.

### Task 2: Timeline KPI Endpoint

**Files:**

- Modify: `server/utils/project-performance-annotations.ts`
- Create: `server/api/projects/[cuid]/annotations/timeline.get.ts`
- Modify: `server/utils/__tests__/project-performance-annotations.test.ts`

- [ ] **Step 1: Write failing KPI tests**

Add tests for event-window date calculation, partial post-window handling, positive position deltas, and status derivation.

Run: `rtk pnpm test server/utils/__tests__/project-performance-annotations.test.ts`

Expected: fail because timeline functions are missing.

- [ ] **Step 2: Implement timeline functions**

Implement:

- `buildAnnotationEvaluationWindow(annotationDate, today?)`
- `buildAnnotationTimelineResponse(annotations, metricsByAnnotationId)`
- lightweight DB aggregation helpers for keyword/page linked target metrics

Run the utility test again and expect pass.

- [ ] **Step 3: Add timeline route**

Add `GET /api/projects/:cuid/annotations/timeline`.

Run: `rtk pnpm test server/utils/__tests__/project-performance-annotations.test.ts`

Expected: pass.

### Task 3: Shared Modal and Link Editor

**Files:**

- Create: `app/components/app/AnnotationLinkEditor.vue`
- Create: `app/components/app/AnnotationDetailModal.vue`
- Create: `app/components/app/AnnotationDetailModal.test.ts`

- [ ] **Step 1: Write failing UI contract tests**

Assert the modal source contains view/edit mode, multi-annotation list handling, separated `Keywords` and `Pages`, and save event emission.

Run: `rtk pnpm test app/components/app/AnnotationDetailModal.test.ts`

Expected: fail because components do not exist.

- [ ] **Step 2: Implement link editor**

Create a chip input component for keyword/page strings with add/remove behavior and optional suggestions.

- [ ] **Step 3: Implement modal**

Create a controlled modal accepting annotations, selected annotation id, pending state, and error text; emit `save` with date, note, keywords, pages.

Run the modal test again and expect pass.

### Task 4: Timeline Page and Navigation

**Files:**

- Create: `app/pages/project/[project]/annotations.vue`
- Create: `app/pages/project-annotations-ui.test.ts`
- Modify: `app/components/app/AppSidebar.vue`

- [ ] **Step 1: Write failing UI contract tests**

Assert the route renders `Annotationen`, `Timeline`, KPI focus filters, summary counters, separated expanded `Keywords` and `Pages`, and uses `AnnotationDetailModal`.

Run: `rtk pnpm test app/pages/project-annotations-ui.test.ts`

Expected: fail because route does not exist.

- [ ] **Step 2: Implement route**

Fetch `/api/projects/:project/annotations/timeline`, render compact timeline cards, filters/search shell, expandable details, and modal editing.

- [ ] **Step 3: Add sidebar nav**

Add `Annotationen` to the `Analyse` nav group with `lucide:message-square-text`.

Run the UI test again and expect pass.

### Task 5: Chart Marker Modal Integration

**Files:**

- Modify: `app/components/app/PrototypeTrendChart.vue`
- Modify: `app/pages/project-performance-actions.test.ts`

- [ ] **Step 1: Write failing chart contract test**

Assert the chart imports/renders `AppAnnotationDetailModal`, opens it from annotation marker clicks, and handles multi-annotation marker lists.

Run: `rtk pnpm test app/pages/project-performance-actions.test.ts`

Expected: fail until chart integration exists.

- [ ] **Step 2: Replace marker click behavior**

Keep hover tooltip behavior but change marker click to open the annotation modal. Save changes through the annotation endpoint and refresh annotations.

Run chart tests and expect pass.

### Task 6: Final Verification

**Files:** all touched files.

- [ ] **Step 1: Run focused tests**

Run:

```bash
rtk pnpm test \
  server/utils/__tests__/project-performance-annotations.test.ts \
  app/components/app/AnnotationDetailModal.test.ts \
  app/pages/project-annotations-ui.test.ts \
  app/pages/project-performance-actions.test.ts \
  app/utils/__tests__/project-performance-chart.test.ts
```

Expected: all focused tests pass.

- [ ] **Step 2: Run typecheck**

Run: `rtk pnpm typecheck`

Expected: typecheck exits 0.
