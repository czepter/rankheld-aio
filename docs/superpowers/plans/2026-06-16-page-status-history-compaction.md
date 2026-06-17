# Page Status History Compaction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render a compact page status change timeline instead of the raw status check list.

**Architecture:** Extend the existing `app/utils/project-page-status.ts` helper with pure timeline classification and adjacent compaction. The page detail view imports the helper, computes `statusTimeline`, and renders that compact list without URL rows.

**Tech Stack:** Nuxt 4, Vue computed state, TypeScript, Vitest.

---

## File Structure

- Modify: `app/utils/project-page-status.ts`
  - Add `PageStatusHistoryEvent` and `PageStatusTimelineEntry` types.
  - Add `buildPageStatusTimeline(events)` to classify events and collapse adjacent visible states.
- Modify: `app/utils/__tests__/project-page-status.test.ts`
  - Add focused TDD coverage for website status compaction, `statusCode === 0`, state changes, counts, and absence of `finalUrl`.
- Modify: `app/pages/project/[project]/pages/[slug].vue`
  - Import `buildPageStatusTimeline`.
  - Add a computed `statusTimeline`.
  - Render `Status-Verlauf` from the compact timeline instead of raw `statusHistory`.

## Task 1: Add Failing Helper Tests

**Files:**

- Modify: `app/utils/__tests__/project-page-status.test.ts`

- [x] **Step 1: Add status timeline tests**

Append tests that call `buildPageStatusTimeline` with raw history events:

```ts
describe("project page status timeline", () => {
  it("collapses repeated website statuses into one visible row", () => {
    const timeline = buildPageStatusTimeline([
      {
        checkedAt: "2026-06-16T04:00:00.000Z",
        statusCode: 200,
        finalUrl: "https://example.com/page",
        errorMessage: null,
      },
      {
        checkedAt: "2026-06-15T04:00:00.000Z",
        statusCode: 200,
        finalUrl: "https://example.com/page",
        errorMessage: null,
      },
    ]);

    expect(timeline).toEqual([
      expect.objectContaining({
        checkedAt: "2026-06-16T04:00:00.000Z",
        label: "HTTP 200",
        kind: "website-status",
        count: 2,
        hiddenCount: 1,
      }),
    ]);
  });

  it("renders status code zero as a technical rendering error", () => {
    const timeline = buildPageStatusTimeline([
      {
        checkedAt: "2026-06-16T04:00:00.000Z",
        statusCode: 0,
        finalUrl: null,
        errorMessage: "Browserless connection failed",
      },
      {
        checkedAt: "2026-06-15T04:00:00.000Z",
        statusCode: 0,
        finalUrl: null,
        errorMessage: "Browserless connection failed",
      },
    ]);

    expect(timeline[0]).toMatchObject({
      label: "Rendering-Fehler",
      kind: "technical-error",
      count: 2,
      hiddenCount: 1,
    });
  });

  it("keeps non-adjacent status changes visible", () => {
    const timeline = buildPageStatusTimeline([
      {
        checkedAt: "2026-06-16T04:00:00.000Z",
        statusCode: 200,
        finalUrl: null,
        errorMessage: null,
      },
      {
        checkedAt: "2026-06-15T04:00:00.000Z",
        statusCode: 0,
        finalUrl: null,
        errorMessage: "Browserless timeout",
      },
      {
        checkedAt: "2026-06-14T04:00:00.000Z",
        statusCode: 200,
        finalUrl: null,
        errorMessage: null,
      },
    ]);

    expect(timeline.map((entry) => entry.label)).toEqual([
      "HTTP 200",
      "Rendering-Fehler",
      "HTTP 200",
    ]);
  });

  it("tracks visible rows and raw checks without exposing final urls", () => {
    const timeline = buildPageStatusTimeline([
      {
        checkedAt: "2026-06-16T04:00:00.000Z",
        statusCode: 404,
        finalUrl: "https://example.com/404",
        errorMessage: null,
      },
    ]);

    expect(timeline).toHaveLength(1);
    expect(timeline[0]).not.toHaveProperty("finalUrl");
    expect(timeline[0]).toMatchObject({ totalChecks: 1, visibleChanges: 1 });
  });
});
```

- [x] **Step 2: Run the focused test and verify it fails**

Run:

```bash
rtk pnpm vitest run app/utils/__tests__/project-page-status.test.ts --reporter=dot
```

Expected: FAIL because `buildPageStatusTimeline` is not exported.

## Task 2: Implement Timeline Helper

**Files:**

- Modify: `app/utils/project-page-status.ts`

- [x] **Step 1: Add exported types and helper**

Implement a pure helper that returns rows with `kind`, `label`, `checkedAt`,
`count`, `hiddenCount`, `visibleChanges`, and `totalChecks`. Use a private
classification signature so adjacent rows collapse only when their visible state
matches.

- [x] **Step 2: Run focused tests**

Run:

```bash
rtk pnpm vitest run app/utils/__tests__/project-page-status.test.ts --reporter=dot
```

Expected: PASS.

## Task 3: Render Compact Timeline In Page Detail

**Files:**

- Modify: `app/pages/project/[project]/pages/[slug].vue`

- [x] **Step 1: Import and compute timeline**

Import `buildPageStatusTimeline` from `~/utils/project-page-status` and add:

```ts
const statusTimeline = computed(() =>
  buildPageStatusTimeline(pageStatus.value?.statusHistory ?? []),
);
const statusTimelineSummary = computed(() => {
  const first = statusTimeline.value[0];
  if (!first) return "0 Änderungen";
  return `${formatInt(first.visibleChanges)} Änderungen aus ${formatInt(first.totalChecks)} Checks`;
});
```

- [x] **Step 2: Replace the raw status history template**

Change the card title to `Status-Verlauf`, render `statusTimeline`, remove the
`event.finalUrl` paragraph, and keep error text out of the compact row.

- [x] **Step 3: Add a source-level UI contract test**

Extend `app/pages/project-keyword-target-pages-ui.test.ts` or create a small
page-status UI contract test that verifies the page source contains
`Status-Verlauf`, `statusTimeline`, and does not contain the old raw
`event.finalUrl` paragraph.

## Task 4: Verify

**Files:**

- No new files beyond the implementation and tests.

- [x] **Step 1: Run focused unit tests**

```bash
rtk pnpm vitest run app/utils/__tests__/project-page-status.test.ts app/pages/project-page-status-history-ui.test.ts --reporter=dot
```

Expected: PASS.

- [x] **Step 2: Run typecheck if local generated Nuxt types are available**

```bash
rtk pnpm typecheck
```

Expected: PASS, or report the missing local prerequisite if `.nuxt` generation
is unavailable.
