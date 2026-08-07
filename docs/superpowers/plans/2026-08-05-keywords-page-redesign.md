# Keywords-Seite Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reduce the tracked-keywords table from eleven columns to seven while adding the ranking page title and per-keyword competitor context, and split the two empty rank states the page currently renders as a single dash.

**Architecture:** All new data derives from SERP items `server/services/serp/list.ts` already materializes, so no new endpoint and no new query. Pure derivation logic lands in `server/services/serp/keyword-competitors.ts` where it can be unit tested without a database. `AppPrototypeDataTable` gains three additive props (custom sort values, always-last rows, anchor-based row links) so its ten existing callers stay untouched. The page itself becomes a thin composition of four new cell components plus one filter-bar component.

**Tech Stack:** Nuxt 4, Vue 3 `<script setup>`, TypeScript, Tailwind, `@nuxtjs/i18n`, reka-ui primitives (`app/components/ui/`), Vitest, Drizzle ORM, Postgres/TimescaleDB.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-08-05-keywords-page-redesign-design.md` — read it before starting.
- No new API endpoint, no new database query. Every added field derives from data `listTrackedKeywordDtos` already loads.
- `AppPrototypeDataTable` changes must be additive. Ten other pages pass `row-to`; none of them may need edits. Verify with `grep -rn ":row-to" app/pages app/components`.
- No DB-level enums. State unions live in TypeScript/Zod under `packages/types/` or `shared/`, never as `pgEnum`.
- All user-visible copy goes through i18n. Add every key to **both** `i18n/locales/de.ts` and `i18n/locales/en.ts`. German is the source of truth for wording.
- Component and page tests in this repo are **source-string tests**: `readFileSync` the `.vue` file and assert on its contents. Follow that pattern — do not introduce `@vue/test-utils` mounting into files that do not already use it.
- Know what those tests are worth. `expect(source).toContain("hasAnyChange")` passes if the identifier appears in a comment; it verifies that the code was written, not that it behaves. They are change detectors, and this plan's test names describe intent the assertion cannot prove. The behavioural guarantees in this plan come from three places instead: the pure-function unit tests in Task 2, the endpoint snapshots in Tasks 1 and 3, and the manual check in Task 11 Step 8. Do not skip that manual check on the grounds that "the tests pass".
- Exact German labels, copied verbatim: rank states `"nicht gelistet"` and `"nicht gemessen"`. Status segmented control: `"Aktiv"`, `"Pausiert"`, `"Alle"`.
- Unit tests: `npm run test:unit`. Lint: `npm run lint`. Typecheck: `npm run typecheck`.
- Commit after every task. Branch is `feat/serp-ui-overhaul`; do not merge anywhere.
- `npm run lint` runs `prettier --write` across the whole repo, and the markdown under `docs/` has never been prettier-formatted (this plan and the 2026-08-04 one both fail `--check` today). Expect the lint step to leave reformatted docs in the working tree. Do not stage them with a code commit — either commit the doc reformatting on its own or `git checkout -- docs/` after linting.

---

## File Structure

**Backend (derivation only, no I/O changes):**

- `shared/types/serp-rankings.ts` — extend `TrackedKeywordDto` with `rankingTitle` and the competitor summary fields; add the `TrackedKeywordCompetitorSummary` type.
- `server/services/serp/keyword-competitors.ts` — add `summarizeKeywordCompetitors`, a pure function. This file already owns `matchKeywordCompetitors`; the new function is its natural neighbour and keeps the logic testable without a database.
- `server/services/serp/list.ts` — wire both new fields into the DTO.

**Table component (additive props):**

- `app/components/app/PrototypeDataTable.vue` — custom sort values, always-last rows, initial sort, anchor-based row links.

**New cell components (one responsibility each):**

- `app/components/app/KeywordRankCell.vue` — the three rank states.
- `app/components/app/RankingPageCell.vue` — title + path + cannibalization warning.
- `app/components/app/KeywordCompetitorCell.vue` — top competitor + distance + count ahead.
- `app/components/app/KeywordSerpFeatureCell.vue` — stacked, muted features with `related_searches` dropped.
- `app/components/app/KeywordFilterBar.vue` — search, segmented status, filter popover, chips, counter.

**Page:**

- `app/pages/project/[project]/serp-tracking/keywords/index.vue` — composition only. Loses `sortedByPosition`, `formatLastMeasured`, four column definitions and their `rowFor` branches.

**i18n:**

- `i18n/locales/de.ts`, `i18n/locales/en.ts` — keys are added in the task that consumes them; dead keys are removed in the final task.

---

### Task 1: `rankingTitle` on the tracked-keyword DTO

The page needs the title of the own result that ranks, so a user can tell whether the _right_ page ranks. `list.ts` already holds the full parsed item via `ownItemForDomain`; only `url` is read from it today.

**Files:**

- Modify: `shared/types/serp-rankings.ts:85` (right after `rankingUrl`)
- Modify: `server/services/serp/list.ts:118` (right after `rankingUrl`)
- Test: `shared/types/__tests__/serp-rankings.test.ts`

**Interfaces:**

- Consumes: `SerpResultItem.title` (`shared/types/serp-rankings.ts:33`), already non-optional.
- Produces: `TrackedKeywordDto.rankingTitle: string | null` — consumed by Task 6 and Task 10.

- [ ] **Step 1: Write the failing test**

In `shared/types/__tests__/serp-rankings.test.ts`, inside the existing
`it("shapes a TrackedKeywordDto with the resolved group fields", ...)` block,
add `rankingTitle` to the object literal directly after the existing
`rankingUrl` property, and add a new assertion at the end of the same `it`
block:

```ts
expect(dto.rankingTitle).toBe("Hochzeitsfotograf Jena — 50mm freunde");
```

The object literal property to add:

```ts
      rankingTitle: "Hochzeitsfotograf Jena — 50mm freunde",
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test:unit -- shared/types/__tests__/serp-rankings.test.ts`
Expected: FAIL — TypeScript reports `Object literal may only specify known properties, and 'rankingTitle' does not exist in type 'TrackedKeywordDto'`.

- [ ] **Step 3: Add the DTO field**

In `shared/types/serp-rankings.ts`, directly below the `rankingUrl` field of `TrackedKeywordDto`:

```ts
/** Title of the own result that ranks today; null when unranked or pending. */
rankingTitle: string | null;
```

- [ ] **Step 4: Populate it in the list service**

In `server/services/serp/list.ts`, in the returned object literal, directly below `rankingUrl: currentItem?.url ?? null,`:

```ts
      rankingTitle: currentItem?.title ?? null,
```

`currentItem` is already in scope (`list.ts:73`). No new query.

- [ ] **Step 5: Run tests to verify they pass**

Run: `npm run test:unit -- shared/types/__tests__/serp-rankings.test.ts`
Expected: PASS

- [ ] **Step 6: Run the full unit suite for regressions**

Run: `npm run test:unit`
Expected: PASS. Other suites construct `TrackedKeywordDto` literals; if any fail with a missing-property error, add `rankingTitle: null` to those fixtures.

- [ ] **Step 7: Regenerate the endpoint snapshots**

The DTO is serialised into four characterization snapshots. Growing it breaks
all of them, and they are **integration** tests — the unit suite will not catch
this.

```
server/api/projects/[cuid]/tracked-keywords/__tests__/__snapshots__/index.get.characterization.itest.ts.snap
server/api/projects/[cuid]/tracked-keywords/__tests__/__snapshots__/index.post.characterization.itest.ts.snap
server/api/projects/[cuid]/tracked-keyword-groups/__tests__/__snapshots__/groupId.characterization.itest.ts.snap
server/api/projects/[cuid]/__tests__/__snapshots__/rankings.characterization.itest.ts.snap
```

Run: `npm run test:integration -- -u`

Then **read the snapshot diff before staging it**. The only expected change is
a new `"rankingTitle"` line per keyword object. Any other change means the
service was altered beyond this task — investigate rather than accept.

Run: `git diff --stat -- '*.snap'`
Expected: four files touched, additions only.

- [ ] **Step 8: Commit**

```bash
git add shared/types/serp-rankings.ts server/services/serp/list.ts shared/types/__tests__/serp-rankings.test.ts server/api/projects
git commit -m "feat(serp): carry the ranking page title on the tracked-keyword DTO

The parsed SERP item is already materialized to read its URL; its title
was discarded. A path alone cannot answer whether the right page ranks."
```

---

### Task 2: `summarizeKeywordCompetitors`, a pure derivation

The competitor cell needs three numbers per keyword: which tracked competitor ranks best on this SERP, how far ahead or behind it is, and how many tracked competitors sit ahead. Deriving this in a pure function keeps it testable without a database.

**Files:**

- Modify: `server/services/serp/keyword-competitors.ts`
- Test: `server/services/serp/__tests__/keyword-competitors.test.ts`

**Interfaces:**

- Consumes: `KeywordCompetitor` (`shared/types/serp-rankings.ts:236`) — `{ domain, label, rank, avgPosition, placesAhead }`.
- Produces:

```ts
export type TrackedKeywordCompetitorSummary = {
  top: {
    domain: string;
    label: string | null;
    rank: number;
    placesAhead: number | null;
  } | null;
  ahead: number;
  onSerp: number;
};

export function summarizeKeywordCompetitors(
  competitors: readonly KeywordCompetitor[],
  ownRank: number | null,
): TrackedKeywordCompetitorSummary;
```

Consumed by Task 3 and Task 7.

- [ ] **Step 1: Write the failing tests**

Append to `server/services/serp/__tests__/keyword-competitors.test.ts`. Add
`summarizeKeywordCompetitors` to the existing import from
`"../keyword-competitors"`.

```ts
describe("summarizeKeywordCompetitors", () => {
  const competitor = (
    domain: string,
    rank: number | null,
    placesAhead: number | null,
  ) => ({ domain, label: null, rank, avgPosition: null, placesAhead });

  it("picks the best-ranking listed competitor as the top entry", () => {
    const summary = summarizeKeywordCompetitors(
      [
        competitor("sophie-zahn.com", 4, 14),
        competitor("rubenventuro.de", 31, -13),
        competitor("foto-knipper.de", null, null),
      ],
      18,
    );

    expect(summary.top).toEqual({
      domain: "sophie-zahn.com",
      label: null,
      rank: 4,
      placesAhead: 14,
    });
  });

  it("counts only competitors ranking above the own position as ahead", () => {
    const summary = summarizeKeywordCompetitors(
      [
        competitor("a.de", 4, 14),
        competitor("b.de", 9, 9),
        competitor("c.de", 31, -13),
        competitor("d.de", null, null),
      ],
      18,
    );

    expect(summary.ahead).toBe(2);
    expect(summary.onSerp).toBe(3);
  });

  it("treats every listed competitor as ahead when the own result is unranked", () => {
    const summary = summarizeKeywordCompetitors(
      [
        competitor("a.de", 2, null),
        competitor("b.de", 40, null),
        competitor("c.de", null, null),
      ],
      null,
    );

    expect(summary.ahead).toBe(2);
    expect(summary.onSerp).toBe(2);
    expect(summary.top?.domain).toBe("a.de");
  });

  it("returns a null top entry when no tracked competitor is listed", () => {
    const summary = summarizeKeywordCompetitors(
      [competitor("a.de", null, null), competitor("b.de", null, null)],
      18,
    );

    expect(summary.top).toBeNull();
    expect(summary.ahead).toBe(0);
    expect(summary.onSerp).toBe(0);
  });

  it("separates 'tracks none' from 'tracks some, none listed here'", () => {
    // The page decides whether to render the column at all from this. Without
    // it, a project that tracks five competitors none of which rank anywhere
    // would lose the column and read as a missing feature.
    expect(
      summarizeKeywordCompetitors(
        [competitor("a.de", null, null), competitor("b.de", null, null)],
        18,
      ).tracked,
    ).toBe(2);

    expect(summarizeKeywordCompetitors([], 18).tracked).toBe(0);
  });

  it("returns an empty summary when the project tracks no competitors", () => {
    expect(summarizeKeywordCompetitors([], 18)).toEqual({
      top: null,
      ahead: 0,
      onSerp: 0,
      tracked: 0,
    });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm run test:unit -- server/services/serp/__tests__/keyword-competitors.test.ts`
Expected: FAIL — `summarizeKeywordCompetitors is not a function`.

- [ ] **Step 3: Implement the function**

Append to `server/services/serp/keyword-competitors.ts`:

```ts
/** Per-keyword competitor rollup for the tracked-keywords listing. */
export type TrackedKeywordCompetitorSummary = {
  /** Best-ranking tracked competitor on this SERP; null when none is listed. */
  top: {
    domain: string;
    label: string | null;
    rank: number;
    placesAhead: number | null;
  } | null;
  /** Tracked competitors ranking above the own result. An unranked own result puts every listed competitor ahead. */
  ahead: number;
  /** Tracked competitors listed on this SERP at all. */
  onSerp: number;
  /** Competitors the project tracks, listed here or not. Distinguishes "tracks none" from "none ranks here". */
  tracked: number;
};

export function summarizeKeywordCompetitors(
  competitors: readonly KeywordCompetitor[],
  ownRank: number | null,
): TrackedKeywordCompetitorSummary {
  const listed = competitors.filter(
    (competitor): competitor is KeywordCompetitor & { rank: number } =>
      competitor.rank !== null,
  );

  if (listed.length === 0) {
    return { top: null, ahead: 0, onSerp: 0, tracked: competitors.length };
  }

  const best = listed.reduce((left, right) =>
    right.rank < left.rank ? right : left,
  );

  return {
    top: {
      domain: best.domain,
      label: best.label,
      rank: best.rank,
      placesAhead: best.placesAhead,
    },
    ahead:
      ownRank === null
        ? listed.length
        : listed.filter((competitor) => competitor.rank < ownRank).length,
    onSerp: listed.length,
    tracked: competitors.length,
  };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm run test:unit -- server/services/serp/__tests__/keyword-competitors.test.ts`
Expected: PASS — 5 new tests green, existing tests in the file still green.

- [ ] **Step 5: Commit**

```bash
git add server/services/serp/keyword-competitors.ts server/services/serp/__tests__/keyword-competitors.test.ts
git commit -m "feat(serp): summarize a keyword's tracked competitors

Reduces the per-SERP competitor match to the three values a table row can
show: who ranks best, how far away, how many sit ahead. An unranked own
result counts every listed competitor as ahead rather than reporting zero."
```

---

### Task 3: Competitor summary on the tracked-keyword DTO

Wire Task 2's function into the list service. The tracked competitor domains are loaded **once per request**, not per keyword; when the project tracks none, nothing is computed.

**Files:**

- Modify: `shared/types/serp-rankings.ts` (`TrackedKeywordDto`)
- Modify: `server/services/serp/list.ts`
- Test: `shared/types/__tests__/serp-rankings.test.ts`

**Interfaces:**

- Consumes: `summarizeKeywordCompetitors` and `TrackedKeywordCompetitorSummary` from Task 2; `matchKeywordCompetitors` (`server/services/serp/keyword-competitors.ts:15`); `trackedCompetitorRepo.listByProject(projectId)` returning `{ cuid, domain, label }[]`.
- Produces: `TrackedKeywordDto.competitors: TrackedKeywordCompetitorSummary` — consumed by Task 7 and Task 10.

- [ ] **Step 1: Write the failing test**

In `shared/types/__tests__/serp-rankings.test.ts`, add to the same
`TrackedKeywordDto` object literal from Task 1, after `rankingTitle`:

```ts
      competitors: {
        top: {
          domain: "sophie-zahn.com",
          label: null,
          rank: 4,
          placesAhead: 14,
        },
        ahead: 3,
        onSerp: 5,
        tracked: 5,
      },
```

And a new assertion at the end of the same `it` block:

```ts
expect(dto.competitors.top?.rank).toBe(4);
expect(dto.competitors.ahead).toBe(3);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm run test:unit -- shared/types/__tests__/serp-rankings.test.ts`
Expected: FAIL — `'competitors' does not exist in type 'TrackedKeywordDto'`.

- [ ] **Step 3: Add the DTO field**

In `shared/types/serp-rankings.ts`, add the summary type above `TrackedKeywordDto` (it is shared between the service and the client, so it belongs here rather than in the service file):

```ts
/** Per-keyword competitor rollup carried on the tracked-keywords listing. */
export type TrackedKeywordCompetitorSummary = {
  top: {
    domain: string;
    label: string | null;
    rank: number;
    placesAhead: number | null;
  } | null;
  ahead: number;
  onSerp: number;
  tracked: number;
};
```

Then add to `TrackedKeywordDto`, directly below `rankingTitle`:

```ts
/** Tracked competitors on this keyword's SERP. `top` is null whenever none is listed — the normal case below ~50% competitor coverage. */
competitors: TrackedKeywordCompetitorSummary;
```

In `server/services/serp/keyword-competitors.ts`, replace the locally declared
`TrackedKeywordCompetitorSummary` from Task 2 with a re-export so there is one
definition:

```ts
import type {
  KeywordCompetitor,
  SerpMovement,
  SerpResultItem,
  TrackedKeywordCompetitorSummary,
} from "~~/shared/types/serp-rankings";

export type {
  KeywordCompetitor,
  SerpMovement,
  TrackedKeywordCompetitorSummary,
};
```

Delete the `export type TrackedKeywordCompetitorSummary = {...}` block added in Task 2; the function signature stays identical.

- [ ] **Step 4: Wire the service**

In `server/services/serp/list.ts`, add to the imports:

```ts
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import {
  matchKeywordCompetitors,
  summarizeKeywordCompetitors,
} from "./keyword-competitors";
```

Extend the opening `Promise.all` so the competitor domains load alongside the existing two queries:

```ts
const [tracked, groups, trackedCompetitors] = await Promise.all([
  trackedKeywordRepo.listByProjectOrderedByCreatedAtDesc(projectId),
  loadTrackedKeywordGroupsWithRules(projectId),
  trackedCompetitorRepo.listByProject(projectId),
]);
```

Above the `return tracked.map(...)`, add the constant reused by every row:

```ts
// matchKeywordCompetitors also resolves each competitor's project-wide
// average position. The listing does not render that, so an empty map is
// passed rather than paying for listCompetitorsWithSummary, which walks
// every tracked keyword's latest SERP.
const noAvgPositions = new Map<string, number | null>();
```

Inside the `tracked.map` callback, after `const currentRank = currentItem?.rank ?? null;`:

```ts
const competitors =
  trackedCompetitors.length === 0
    ? { top: null, ahead: 0, onSerp: 0, tracked: 0 }
    : summarizeKeywordCompetitors(
        matchKeywordCompetitors(
          trackedCompetitors,
          currentItems,
          currentRank,
          noAvgPositions,
        ),
        currentRank,
      );
```

And in the returned object literal, directly below `rankingTitle`:

```ts
      competitors,
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npm run test:unit -- shared/types/__tests__/serp-rankings.test.ts`
Expected: PASS

- [ ] **Step 6: Run the full unit suite**

Run: `npm run test:unit`
Expected: PASS. Fixtures constructing a `TrackedKeywordDto` need `competitors: { top: null, ahead: 0, onSerp: 0 }` added.

- [ ] **Step 7: Typecheck**

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 8: Regenerate the endpoint snapshots again**

Same four files as Task 1 Step 7. This task adds a `"competitors"` object per
keyword.

Run: `npm run test:integration -- -u`
Then: `git diff -- '*.snap'`

Expected: every keyword object gains

```
"competitors": {
  "ahead": 0,
  "onSerp": 0,
  "top": null,
},
```

If a fixture project has tracked competitors, `top` may be populated — check
that the domain matches a competitor that project actually tracks. A populated
`top` on a project with no tracked competitors means `listByProject` is being
called with the wrong id.

- [ ] **Step 9: Commit**

```bash
git add shared/types/serp-rankings.ts server/services/serp/keyword-competitors.ts server/services/serp/list.ts shared/types/__tests__/serp-rankings.test.ts server/api/projects
git commit -m "feat(serp): carry per-keyword competitor context on the listing DTO

Derived from the SERP items the listing already materializes and the
project's tracked competitors loaded once per request, so the listing
gains competitor context without a new query.

Skips listCompetitorsWithSummary deliberately: it walks every tracked
keyword's latest SERP to compute project-wide averages the table does
not render."
```

---

### Task 4: Custom sort values and always-last rows in the data table

The rank column will hold a number, `"nicht gelistet"` or `"nicht gemessen"`. `compareTableCellValues` sorts the display strings alphabetically, which puts both labels ahead of every number. The table needs a sort value independent of the displayed one, plus a way to pin rows to the end.

**Files:**

- Modify: `app/components/app/PrototypeDataTable.vue`
- Test: `app/components/app/PrototypeDataTable.test.ts`

**Interfaces:**

- Produces, on `AppPrototypeDataTable`:
  - `sortValueFor?: (row: DataRow, columnKey: string) => TableCellValue | null | undefined` — returning `undefined` falls back to the displayed value.
  - `rowSortsLast?: (row: DataRow) => boolean` — pins a row to the end in every sort state, including the unsorted default.
  - `initialSort?: { columnKey: string; direction: "asc" | "desc" }`
- Consumed by Task 10.

- [ ] **Step 1: Write the failing tests**

Append to `app/components/app/PrototypeDataTable.test.ts`:

```ts
describe("PrototypeDataTable sorting hooks", () => {
  const component = () =>
    readFileSync("app/components/app/PrototypeDataTable.vue", "utf8");

  it("lets a caller supply a sort value separate from the displayed value", () => {
    expect(component()).toContain("sortValueFor?:");
    expect(component()).toContain("props.sortValueFor?.(row, columnKey)");
  });

  it("pins flagged rows to the end regardless of sort direction", () => {
    expect(component()).toContain("rowSortsLast?:");
    expect(component()).toContain("if (leftLast !== rightLast)");
  });

  it("keeps pinned rows last even when no column is sorted", () => {
    // A bare `if (!sortState.columnKey) return props.rows` would bypass the
    // pinning entirely on first render.
    expect(component()).not.toContain(
      "if (!sortState.columnKey) {\n    return props.rows;\n  }",
    );
  });

  it("accepts an initial sort so a page can choose its own default", () => {
    expect(component()).toContain("initialSort?:");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm run test:unit -- app/components/app/PrototypeDataTable.test.ts`
Expected: FAIL — four new assertions fail on missing strings.

- [ ] **Step 3: Add the props**

In `app/components/app/PrototypeDataTable.vue`, extend the `defineProps` object inside `withDefaults` (keep every existing prop):

```ts
    /** Sort key for a cell, independent of what the cell renders. `undefined` falls back to the displayed value. */
    sortValueFor?: (
      row: DataRow,
      columnKey: string,
    ) => TableCellValue | null | undefined;
    /** Rows answering true sort to the end in every sort state — for "no result yet", which is not a rank. */
    rowSortsLast?: (row: DataRow) => boolean;
    /** Sort applied on first render. */
    initialSort?: { columnKey: string; direction: SortDirection };
```

`SortDirection` is declared below `defineProps` today. Move the
`type SortDirection = "asc" | "desc";` declaration **above** the `withDefaults`
call so the prop type can reference it.

- [ ] **Step 4: Seed the initial sort state**

Replace the `sortState` initialiser:

```ts
const sortState = ref<SortState>({
  columnKey: props.initialSort?.columnKey ?? null,
  direction: props.initialSort?.direction ?? "asc",
});
```

- [ ] **Step 5: Rewrite the sort comparator**

Replace the whole `sortedRows` computed:

```ts
const sortValueFor = (row: DataRow, columnKey: string) => {
  const custom = props.sortValueFor?.(row, columnKey);
  return custom === undefined ? toSortable(row[columnKey]) : custom;
};

const sortedRows = computed(() => {
  const hasPinned = Boolean(props.rowSortsLast);
  if (!sortState.value.columnKey && !hasPinned) {
    return props.rows;
  }

  const rowsWithIndex = props.rows.map((row, index) => ({ row, index }));

  rowsWithIndex.sort((left, right) => {
    // Pinned rows leave the ranking entirely: "not measured yet" is a missing
    // result, not a bad one, so it stays last in both directions.
    const leftLast = props.rowSortsLast?.(left.row) ?? false;
    const rightLast = props.rowSortsLast?.(right.row) ?? false;
    if (leftLast !== rightLast) return leftLast ? 1 : -1;

    const columnKey = sortState.value.columnKey;
    if (columnKey) {
      const baseOrder = compareTableCellValues(
        sortValueFor(left.row, columnKey),
        sortValueFor(right.row, columnKey),
      );

      if (baseOrder !== 0) {
        return sortState.value.direction === "asc" ? baseOrder : -baseOrder;
      }
    }

    // Stable fallback: the caller's incoming order survives as the tiebreak,
    // which is how the page gets its volume-descending secondary sort.
    return left.index - right.index;
  });

  return rowsWithIndex.map((entry) => entry.row);
});
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `npm run test:unit -- app/components/app/PrototypeDataTable.test.ts`
Expected: PASS

- [ ] **Step 7: Verify no existing caller broke**

Run: `npm run test:unit`
Expected: PASS — the suites for `dashboard`, `admin/users`, `project/[project]/index`, `search-console/*` all render this table.

Run: `npm run typecheck`
Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add app/components/app/PrototypeDataTable.vue app/components/app/PrototypeDataTable.test.ts
git commit -m "feat(ui): separate sort value from displayed value in the data table

A rank column that renders 'nicht gelistet' next to numbers cannot sort
on its own text. Callers can now supply a sort key per cell and pin rows
to the end, and the pinning survives the unsorted default state.

All three props are optional, so the ten existing callers are unchanged."
```

---

### Task 5: Anchor-based row navigation

The row navigates today, but through a click handler on the `<tr>`. There is no `href`, so no Cmd-click, no middle-click and no target URL in the status bar; and `role="link"` on a `<tr>` destroys the table semantics for screen readers. Anchor mode is opt-in so the ten `row-to` callers keep working untouched.

**Files:**

- Modify: `app/components/app/PrototypeDataTable.vue`
- Test: `app/components/app/PrototypeDataTable.test.ts`

**Interfaces:**

- Produces, on `AppPrototypeDataTable`:
  - `rowHref?: (row: DataRow) => string | undefined`
  - `linkColumnKey?: string` — which cell hosts the anchor.
- When `rowHref` is set, the `<tr>` gets no `role`, no `tabindex` and no click handler. Consumed by Task 10.

- [ ] **Step 1: Write the failing tests**

Append to `app/components/app/PrototypeDataTable.test.ts`:

```ts
describe("PrototypeDataTable row links", () => {
  const component = () =>
    readFileSync("app/components/app/PrototypeDataTable.vue", "utf8");

  it("offers an href-based row link mode", () => {
    expect(component()).toContain("rowHref?:");
    expect(component()).toContain("linkColumnKey?:");
  });

  it("renders a real anchor filling its own cell in link mode", () => {
    // inset-0 resolves against the positioned <td>, so the target is the link
    // column's cell — a <tr> cannot be a positioning context in a table.
    const source = component();
    expect(source).toContain("<NuxtLink");
    expect(source).toContain("absolute inset-0");
    expect(source).toContain("column.key === anchorColumnKey ? 'relative'");
  });

  it("drops the tr link role when the anchor carries the navigation", () => {
    // role="link" on a <tr> costs the row/column semantics screen readers
    // rely on; an anchor inside a cell keeps them.
    expect(component()).toContain("anchorMode ? undefined :");
  });

  it("keeps the legacy click-to-navigate mode for callers passing row-to", () => {
    expect(component()).toContain("rowTo?:");
    expect(component()).toContain("navigateToRow");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm run test:unit -- app/components/app/PrototypeDataTable.test.ts`
Expected: FAIL on the first three blocks.

- [ ] **Step 3: Add the props and the mode flag**

Add to the `defineProps` object:

```ts
    /** Row destination as a plain href. Enables anchor mode: a real link replaces the row click handler. */
    rowHref?: (row: DataRow) => string | undefined;
    /** Which column hosts the anchor in anchor mode. Defaults to the first non-empty-labelled column. */
    linkColumnKey?: string;
```

Below the existing `destinationForRow` helper:

```ts
const anchorMode = computed(() => Boolean(props.rowHref));

const hrefForRow = (row: DataRow) => props.rowHref?.(row);

const anchorColumnKey = computed(
  () =>
    props.linkColumnKey ?? props.columns.find((column) => column.label)?.key,
);
```

- [ ] **Step 4: Make the row markup mode-aware**

Replace the `<tr v-for="(row, rowIndex) in sortedRows">` opening tag:

```html
<tr
  v-for="(row, rowIndex) in sortedRows"
  :key="rowIndex"
  :class="[
          'border-b border-border last:border-0 hover:bg-secondary/40',
          anchorMode || destinationForRow(row) ? 'cursor-pointer' : '',
        ]"
  :role="anchorMode ? undefined : destinationForRow(row) ? 'link' : undefined"
  :tabindex="anchorMode ? undefined : destinationForRow(row) ? 0 : undefined"
  @click="anchorMode ? undefined : navigateToRow(row)"
  @keydown="anchorMode ? undefined : handleRowKeydown($event, row)"
></tr>
```

Replace the `<td>` body so the anchor column becomes a positioning context and hosts the stretched link:

```html
<td
  v-for="column in columns"
  :key="column.key"
  :class="[
            'px-4 py-2 text-[13px]',
            alignmentClass(column.align),
            valueColumnClass(column.align),
            typeof row[column.key] === 'number' ? 'font-mono' : '',
            isUrlLike(row[column.key]) ? 'text-primary/90' : 'text-foreground',
            anchorMode && column.key === anchorColumnKey ? 'relative' : '',
          ]"
>
  <NuxtLink
    v-if="anchorMode && column.key === anchorColumnKey && hrefForRow(row)"
    :to="hrefForRow(row)"
    class="absolute inset-0"
    :aria-label="String(row[column.key] ?? '')"
  />
  <slot :name="`cell-${column.key}`" :row="row" :column="column">
    <span :class="props.cellContentClass?.(row, column)">
      {{ row[column.key] }}
    </span>
  </slot>
</td>
```

**Scope of the hit area — read this before assuming otherwise.** `absolute
inset-0` resolves against the nearest positioned ancestor, which is the `<td>`
carrying `relative`. The anchor therefore covers the **keyword cell**, not the
whole row. A row-wide anchor is not achievable this way: `<tr>` cannot be a
positioning context in a table layout, and an anchor cannot wrap a row in valid
HTML.

That is a deliberate narrowing of today's behaviour, not an oversight. Today the
entire row navigates, which means a click anywhere — including a misclick while
reaching for the checkbox — leaves the page. Restricting the target to the
keyword itself is the more predictable interaction and is what makes Cmd-click,
middle-click and the status-bar URL possible at all.

If a row-wide target is later wanted back, the way to get it is an additional
`@click` on the `<tr>` guarded against `event.target` being interactive — not a
wider anchor. Do not add that in this task.

The anchor sits behind the cell content in the stacking order, so the checkbox
in the select cell and the external `↗` in the ranking-page cell stay clickable
(both carry `relative z-10`).

- [ ] **Step 5: Run tests to verify they pass**

Run: `npm run test:unit -- app/components/app/PrototypeDataTable.test.ts`
Expected: PASS

- [ ] **Step 6: Verify no existing caller broke**

Run: `npm run test:unit && npm run typecheck`
Expected: PASS, no type errors.

- [ ] **Step 7: Commit**

```bash
git add app/components/app/PrototypeDataTable.vue app/components/app/PrototypeDataTable.test.ts
git commit -m "feat(ui): offer real anchor navigation for data table rows

Click-handler rows navigate, but offer no Cmd-click, no middle-click and
no target URL in the status bar, and role=\"link\" on a tr costs the
table semantics screen readers depend on.

Anchor mode is opt-in via row-href, so the ten callers passing row-to
keep their current behaviour."
```

---

### Task 6: `KeywordRankCell` — three states, one cell

**Files:**

- Create: `app/components/app/KeywordRankCell.vue`
- Create: `app/components/app/KeywordRankCell.test.ts`
- Modify: `i18n/locales/de.ts`, `i18n/locales/en.ts`

**Interfaces:**

- Consumes: `TrackedKeywordDto.position` and `TrackedKeywordDto.pending`.
- Produces: `<AppKeywordRankCell :position="number | null" :pending="boolean" />`. Consumed by Task 10.

- [ ] **Step 1: Add the i18n keys**

In `i18n/locales/de.ts`, inside `serp.keywordsPage`, after the `columns` block:

```ts
      rank: {
        notListed: "nicht gelistet",
        notMeasured: "nicht gemessen",
        notListedHint: "Gemessen, aber nicht unter den erfassten Ergebnissen",
        notMeasuredHint: "Noch keine Messung für dieses Keyword",
      },
```

The same block in `i18n/locales/en.ts`, inside its `serp.keywordsPage`:

```ts
      rank: {
        notListed: "not listed",
        notMeasured: "not measured",
        notListedHint: "Measured, but absent from the captured results",
        notMeasuredHint: "No measurement for this keyword yet",
      },
```

- [ ] **Step 2: Write the failing test**

Create `app/components/app/KeywordRankCell.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "KeywordRankCell.vue");
const source = () => readFileSync(componentPath, "utf8");

describe("KeywordRankCell", () => {
  it("distinguishes never-measured from measured-but-absent", () => {
    // The page conflated both into a single dash; the DTO has carried the
    // distinction as `pending` all along.
    expect(source()).toContain("props.pending");
    expect(source()).toContain("rank.notMeasured");
    expect(source()).toContain("rank.notListed");
  });

  it("renders the numeric rank when there is one", () => {
    expect(source()).toContain("props.position !== null");
  });

  it("never renders a bare dash for either empty state", () => {
    expect(source()).not.toContain('"—"');
  });

  it("explains each empty state via a title attribute rather than in the label", () => {
    // The capture depth is an implementation detail; it belongs in a hint,
    // not in the visible text.
    expect(source()).toContain("notListedHint");
    expect(source()).toContain("notMeasuredHint");
  });

  it("uses i18n for every label", () => {
    expect(source()).toContain("useI18n");
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm run test:unit -- app/components/app/KeywordRankCell.test.ts`
Expected: FAIL — `ENOENT ... KeywordRankCell.vue`.

- [ ] **Step 4: Implement the component**

Create `app/components/app/KeywordRankCell.vue`:

```vue
<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{
  position: number | null;
  pending: boolean;
}>();

const { t } = useI18n();

// Three states, not two: `pending` means no run has happened yet, while a
// null position on a measured keyword means the SERP was captured and the
// own domain was not in it. Rendering both as a dash loses that.
const state = computed<"ranked" | "notListed" | "notMeasured">(() => {
  if (props.pending) return "notMeasured";
  return props.position !== null ? "ranked" : "notListed";
});

const label = computed(() => {
  if (state.value === "ranked") return String(props.position);
  return state.value === "notMeasured"
    ? t("serp.keywordsPage.rank.notMeasured")
    : t("serp.keywordsPage.rank.notListed");
});

const hint = computed(() => {
  if (state.value === "ranked") return undefined;
  return state.value === "notMeasured"
    ? t("serp.keywordsPage.rank.notMeasuredHint")
    : t("serp.keywordsPage.rank.notListedHint");
});
</script>

<template>
  <span
    v-if="state === 'ranked'"
    class="font-mono tabular-nums text-sm font-semibold text-foreground"
    >{{ label }}</span
  >
  <span
    v-else
    class="text-[11px]"
    :class="
      state === 'notMeasured'
        ? 'text-muted-foreground/70'
        : 'text-muted-foreground'
    "
    :title="hint"
    >{{ label }}</span
  >
</template>
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm run test:unit -- app/components/app/KeywordRankCell.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add app/components/app/KeywordRankCell.vue app/components/app/KeywordRankCell.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): split the two empty rank states into distinct cells

'Never measured' and 'measured, not in the results' rendered as the same
dash, though the DTO has carried the distinction as pending all along.

The capture depth stays out of the visible label and moves to a title
hint: it is an implementation detail the reader has no way to know."
```

---

### Task 7: `RankingPageCell` — title over path

**Files:**

- Create: `app/components/app/RankingPageCell.vue`
- Create: `app/components/app/RankingPageCell.test.ts`
- Modify: `i18n/locales/de.ts`, `i18n/locales/en.ts`

**Interfaces:**

- Consumes: `TrackedKeywordDto.rankingUrl`, `.rankingTitle` (Task 1), `.cannibalizationUrls`.
- Produces: `<AppRankingPageCell :url="string | null" :title="string | null" :cannibalization-urls="string[]" />`. Consumed by Task 10.

- [ ] **Step 1: Add the i18n keys**

In `i18n/locales/de.ts`, inside `serp.keywordsPage`, after the `rank` block:

```ts
      rankingPage: {
        none: "—",
        openInNewTab: "Seite in neuem Tab öffnen",
        untitled: "Ohne Titel",
      },
```

In `i18n/locales/en.ts`:

```ts
      rankingPage: {
        none: "—",
        openInNewTab: "Open page in a new tab",
        untitled: "Untitled",
      },
```

- [ ] **Step 2: Write the failing test**

Create `app/components/app/RankingPageCell.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "RankingPageCell.vue");
const source = () => readFileSync(componentPath, "utf8");

describe("RankingPageCell", () => {
  it("puts the page title above the path", () => {
    expect(source()).toContain("props.title");
    expect(source()).toContain("props.url");
  });

  it("links to the live page in a new tab, not to the detail route", () => {
    // The row itself already navigates to the keyword detail; this link has
    // to be the other destination or it is redundant.
    expect(source()).toContain('target="_blank"');
    expect(source()).toContain('rel="noopener noreferrer"');
  });

  it("stops its click from triggering the row navigation", () => {
    expect(source()).toContain("@click.stop");
  });

  it("strips the protocol from the displayed path", () => {
    expect(source()).toContain("replace(/^https?:\\/\\//i");
  });

  it("keeps the cannibalization warning", () => {
    expect(source()).toContain("cannibalizationUrls");
    expect(source()).toContain("lucide:triangle-alert");
  });

  it("falls back to a label when a ranking result carries no title", () => {
    expect(source()).toContain("rankingPage.untitled");
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm run test:unit -- app/components/app/RankingPageCell.test.ts`
Expected: FAIL — file does not exist.

- [ ] **Step 4: Implement the component**

Create `app/components/app/RankingPageCell.vue`:

```vue
<script setup lang="ts">
import { computed } from "vue";

const props = defineProps<{
  url: string | null;
  title: string | null;
  cannibalizationUrls: string[];
}>();

const { t } = useI18n();

const displayPath = computed(() =>
  props.url ? props.url.replace(/^https?:\/\//i, "") : null,
);

const displayTitle = computed(
  () => props.title ?? t("serp.keywordsPage.rankingPage.untitled"),
);
</script>

<template>
  <div v-if="url" class="min-w-0">
    <a
      :href="url"
      target="_blank"
      rel="noopener noreferrer"
      :title="t('serp.keywordsPage.rankingPage.openInNewTab')"
      class="relative z-10 block truncate text-[13px] font-medium text-foreground hover:text-primary"
      @click.stop
    >
      {{ displayTitle }}
      <Icon
        name="lucide:external-link"
        class="ml-0.5 inline size-3 align-[-1px]"
        aria-hidden="true"
      />
    </a>
    <div class="flex items-center gap-1.5">
      <span class="truncate text-[11px] text-muted-foreground" :title="url">
        {{ displayPath }}
      </span>
      <Icon
        v-if="cannibalizationUrls.length > 0"
        name="lucide:triangle-alert"
        class="size-3 shrink-0 text-warning"
        :title="
          t('serp.rankings.cannibalizationTooltip', {
            url: cannibalizationUrls[0],
          })
        "
      />
    </div>
  </div>
  <span v-else class="text-[11px] italic text-muted-foreground/70">{{
    t("serp.keywordsPage.rankingPage.none")
  }}</span>
</template>
```

`relative z-10` lifts the external link above the row's stretched anchor from Task 5, and `@click.stop` keeps a click on it from bubbling.

- [ ] **Step 5: Run test to verify it passes**

Run: `npm run test:unit -- app/components/app/RankingPageCell.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add app/components/app/RankingPageCell.vue app/components/app/RankingPageCell.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): show the ranking page title above its path

A truncated path cannot answer whether the right page ranks for a
keyword. The title comes from the SERP item the listing already parses.

The link opens the live page in a new tab and stops propagation, so it
stays distinct from the row's own navigation to the keyword detail."
```

---

### Task 8: `KeywordCompetitorCell` — who is ahead, and by how much

Below roughly 50% competitor coverage this cell is empty more often than it is filled, so the empty state is the main case, not an edge case.

**Files:**

- Create: `app/components/app/KeywordCompetitorCell.vue`
- Create: `app/components/app/KeywordCompetitorCell.test.ts`
- Modify: `i18n/locales/de.ts`, `i18n/locales/en.ts`

**Interfaces:**

- Consumes: `TrackedKeywordCompetitorSummary` (Task 3).
- Produces: `<AppKeywordCompetitorCell :summary="TrackedKeywordCompetitorSummary" />`. Consumed by Task 10.

- [ ] **Step 1: Add the i18n keys**

In `i18n/locales/de.ts`, inside `serp.keywordsPage`, after `rankingPage`:

```ts
      competitor: {
        noneOnSerp: "keiner getrackt gelistet",
        aheadOfYou: "{count} vor dir",
        behindYou: "{count} hinter dir",
        aheadCount: "{ahead} von {total} voraus",
        listedCount: "{total} von {total} gelistet",
      },
```

In `i18n/locales/en.ts`:

```ts
      competitor: {
        noneOnSerp: "no tracked competitor listed",
        aheadOfYou: "{count} ahead of you",
        behindYou: "{count} behind you",
        aheadCount: "{ahead} of {total} ahead",
        listedCount: "{total} of {total} listed",
      },
```

- [ ] **Step 2: Write the failing test**

Create `app/components/app/KeywordCompetitorCell.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "KeywordCompetitorCell.vue");
const source = () => readFileSync(componentPath, "utf8");

describe("KeywordCompetitorCell", () => {
  it("names the best-ranking competitor with its rank", () => {
    expect(source()).toContain("summary.top");
    expect(source()).toContain("#{{");
  });

  it("colours the rank by whether the competitor is ahead or behind", () => {
    expect(source()).toContain("text-destructive");
    expect(source()).toContain("text-success");
  });

  it("renders a first-class empty state, not a dash", () => {
    // No tracked competitor exceeds ~64% coverage, so an empty cell is the
    // common case rather than an edge case.
    expect(source()).toContain("competitor.noneOnSerp");
  });

  it("reports how many tracked competitors sit ahead", () => {
    expect(source()).toContain("competitor.aheadCount");
  });

  it("prefers a competitor's label over its bare domain when one is set", () => {
    expect(source()).toContain("top.label ??");
  });

  it("uses i18n for every label", () => {
    expect(source()).toContain("useI18n");
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm run test:unit -- app/components/app/KeywordCompetitorCell.test.ts`
Expected: FAIL — file does not exist.

- [ ] **Step 4: Implement the component**

Create `app/components/app/KeywordCompetitorCell.vue`:

```vue
<script setup lang="ts">
import { computed } from "vue";
import type { TrackedKeywordCompetitorSummary } from "~~/shared/types/serp-rankings";

const props = defineProps<{ summary: TrackedKeywordCompetitorSummary }>();

const { t } = useI18n();

const top = computed(() => props.summary.top);

const displayName = computed(() => top.value?.label ?? top.value?.domain ?? "");

// placesAhead is positive when the competitor outranks the own result and
// null when either side is unranked (see matchKeywordCompetitors).
const isAhead = computed(() => (top.value?.placesAhead ?? 0) > 0);

const distanceLabel = computed(() => {
  const places = top.value?.placesAhead ?? null;
  if (places === null) return null;
  return places > 0
    ? t("serp.keywordsPage.competitor.aheadOfYou", { count: places })
    : t("serp.keywordsPage.competitor.behindYou", { count: -places });
});

const countLabel = computed(() =>
  t("serp.keywordsPage.competitor.aheadCount", {
    ahead: props.summary.ahead,
    total: props.summary.onSerp,
  }),
);
</script>

<template>
  <div v-if="top" class="min-w-0">
    <div class="flex items-baseline gap-1.5 truncate text-[13px]">
      <span
        class="font-mono font-semibold"
        :class="isAhead ? 'text-destructive' : 'text-success'"
        >#{{ top.rank }}</span
      >
      <span class="truncate text-foreground" :title="top.domain">{{
        displayName
      }}</span>
    </div>
    <div class="truncate text-[11px] text-muted-foreground">
      <template v-if="distanceLabel">{{ distanceLabel }} · </template
      >{{ countLabel }}
    </div>
  </div>
  <span v-else class="text-[11px] italic text-muted-foreground/70">{{
    t("serp.keywordsPage.competitor.noneOnSerp")
  }}</span>
</template>
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm run test:unit -- app/components/app/KeywordCompetitorCell.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add app/components/app/KeywordCompetitorCell.vue app/components/app/KeywordCompetitorCell.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): show the leading tracked competitor per keyword

Names the best-ranking tracked competitor, the gap in places, and how
many tracked competitors sit ahead.

The empty state gets real copy rather than a dash: no tracked competitor
in the reference project exceeds 64% SERP coverage, so an empty cell is
the common case."
```

---

### Task 9: `KeywordSerpFeatureCell` — signal instead of badge wall

`related_searches` is present on every keyword in the reference project and separates nothing. The remaining features stack vertically in muted type rather than wrapping as an accent-coloured badge cloud that makes row heights uneven.

**Files:**

- Create: `app/components/app/KeywordSerpFeatureCell.vue`
- Create: `app/components/app/KeywordSerpFeatureCell.test.ts`
- Modify: `i18n/locales/de.ts`, `i18n/locales/en.ts`

**Interfaces:**

- Consumes: `TrackedKeywordDto.features: SerpFeatureFlag[]`.
- Produces: `<AppKeywordSerpFeatureCell :features="SerpFeatureFlag[]" />`. Consumed by Task 10.

- [ ] **Step 1: Add the i18n keys**

In `i18n/locales/de.ts`, inside `serp.keywordsPage`, after `competitor`:

```ts
      serpFeatures: {
        none: "—",
        more: "+{count}",
        allTitle: "Alle SERP-Features: {list}",
      },
```

In `i18n/locales/en.ts`:

```ts
      serpFeatures: {
        none: "—",
        more: "+{count}",
        allTitle: "All SERP features: {list}",
      },
```

- [ ] **Step 2: Write the failing test**

Create `app/components/app/KeywordSerpFeatureCell.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(
  import.meta.dirname,
  "KeywordSerpFeatureCell.vue",
);
const source = () => readFileSync(componentPath, "utf8");

describe("KeywordSerpFeatureCell", () => {
  it("drops related_searches, which is present on every keyword", () => {
    expect(source()).toContain('"related_searches"');
    expect(source()).toContain("HIDDEN_FEATURES");
  });

  it("caps the visible features and summarises the rest", () => {
    expect(source()).toContain("VISIBLE_LIMIT");
    expect(source()).toContain("serpFeatures.more");
  });

  it("claims presence, never ownership", () => {
    // The listing DTO carries `features` only — featureOwnership lives on the
    // snapshot. A checkmark here would assert something unknown.
    expect(source()).not.toContain("ownership");
    expect(source()).not.toContain("owned");
  });

  it("keeps the full list reachable as a title attribute", () => {
    expect(source()).toContain("serpFeatures.allTitle");
  });

  it("renders muted, stacked entries rather than accent badges", () => {
    expect(source()).toContain("text-muted-foreground");
    expect(source()).not.toContain("AppSerpFeatureBadge");
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm run test:unit -- app/components/app/KeywordSerpFeatureCell.test.ts`
Expected: FAIL — file does not exist.

- [ ] **Step 4: Implement the component**

Create `app/components/app/KeywordSerpFeatureCell.vue`:

```vue
<script setup lang="ts">
import { computed } from "vue";
import type { SerpFeatureFlag } from "~~/shared/types/serp-rankings";

const props = defineProps<{ features: SerpFeatureFlag[] }>();

const { t } = useI18n();

// Present on every keyword in practice, so it separates nothing. It stays on
// the DTO and on the detail page; it just earns no row space here.
const HIDDEN_FEATURES: SerpFeatureFlag[] = ["related_searches"];

const VISIBLE_LIMIT = 3;

const FEATURE_LABELS: Record<SerpFeatureFlag, string> = {
  featured_snippet: "Snippet",
  people_also_ask: "PAA",
  local_pack: "Local",
  map: "Map",
  knowledge_graph: "Knowledge",
  images: "Bilder",
  video: "Video",
  shopping: "Shopping",
  top_stories: "News",
  related_searches: "Related",
  ai_overview: "AI",
  sitelinks: "Sitelinks",
};

const relevant = computed(() =>
  props.features.filter((feature) => !HIDDEN_FEATURES.includes(feature)),
);

const visible = computed(() => relevant.value.slice(0, VISIBLE_LIMIT));

const overflow = computed(() =>
  Math.max(0, relevant.value.length - VISIBLE_LIMIT),
);

const allTitle = computed(() =>
  t("serp.keywordsPage.serpFeatures.allTitle", {
    list: relevant.value.map((feature) => FEATURE_LABELS[feature]).join(", "),
  }),
);
</script>

<template>
  <div
    v-if="relevant.length > 0"
    class="flex flex-col gap-0.5 text-[11px] leading-tight text-muted-foreground"
    :title="allTitle"
  >
    <span v-for="feature in visible" :key="feature">{{
      FEATURE_LABELS[feature]
    }}</span>
    <span v-if="overflow > 0" class="text-muted-foreground/70">{{
      t("serp.keywordsPage.serpFeatures.more", { count: overflow })
    }}</span>
  </div>
  <span v-else class="text-[11px] text-muted-foreground/70">{{
    t("serp.keywordsPage.serpFeatures.none")
  }}</span>
</template>
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm run test:unit -- app/components/app/KeywordSerpFeatureCell.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add app/components/app/KeywordSerpFeatureCell.vue app/components/app/KeywordSerpFeatureCell.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): quiet the SERP feature column

related_searches appears on every keyword and separates nothing, so it
leaves the listing while staying on the DTO and the detail page.

The remaining features stack in muted type instead of wrapping as accent
badges that made row heights uneven, and claim presence rather than
ownership: the listing DTO has no featureOwnership to justify a checkmark."
```

---

### Task 10: `KeywordFilterBar` — segmented status, popover, chips, counter

Status stays visible because `statusFilter` defaults to `"active"`: the page filters on first load without saying so. Group, device and frequency move into a popover, and every set filter reports itself as a chip.

**Files:**

- Create: `app/components/app/KeywordFilterBar.vue`
- Create: `app/components/app/KeywordFilterBar.test.ts`
- Modify: `i18n/locales/de.ts`, `i18n/locales/en.ts`

**Interfaces:**

- Consumes: `Popover`, `PopoverContent`, `PopoverTrigger` from `app/components/ui/popover`; `AppPrototypeSelectFilter` for the popover selects.
- Produces:

```ts
type StatusFilter = "active" | "paused" | "all";
type DeviceFilter = "all" | "desktop" | "mobile";
type FrequencyFilter = "all" | "low" | "medium" | "high";

defineProps<{
  search: string;
  status: StatusFilter;
  group: string;
  device: DeviceFilter;
  frequency: FrequencyFilter;
  groups: { id: string; name: string }[];
  visibleCount: number;
  totalCount: number;
  lastMeasuredAt: string | null;
}>();

defineEmits<{
  "update:search": [value: string];
  "update:status": [value: StatusFilter];
  "update:group": [value: string];
  "update:device": [value: DeviceFilter];
  "update:frequency": [value: FrequencyFilter];
  reset: [];
}>();
```

Consumed by Task 11.

- [ ] **Step 1: Add the i18n keys**

In `i18n/locales/de.ts`, inside `serp.keywordsPage`, after `serpFeatures`:

```ts
      filterBar: {
        filters: "Filter",
        resetAll: "Alle zurücksetzen",
        countOfTotal: "{visible} von {total} Keywords",
        lastMeasured: "zuletzt gemessen {relative}",
        neverMeasured: "noch nie gemessen",
        deviceLabel: "Gerät",
        deviceAll: "Alle Geräte",
        frequencyLabel: "Häufigkeit",
        frequencyAll: "Alle Häufigkeiten",
        chipGroup: "Gruppe: {value}",
        chipDevice: "Gerät: {value}",
        chipFrequency: "Häufigkeit: {value}",
        removeFilter: "Filter entfernen",
      },
```

In `i18n/locales/en.ts`:

```ts
      filterBar: {
        filters: "Filters",
        resetAll: "Reset all",
        countOfTotal: "{visible} of {total} keywords",
        lastMeasured: "last measured {relative}",
        neverMeasured: "never measured",
        deviceLabel: "Device",
        deviceAll: "All devices",
        frequencyLabel: "Frequency",
        frequencyAll: "All frequencies",
        chipGroup: "Group: {value}",
        chipDevice: "Device: {value}",
        chipFrequency: "Frequency: {value}",
        removeFilter: "Remove filter",
      },
```

- [ ] **Step 2: Write the failing test**

Create `app/components/app/KeywordFilterBar.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "KeywordFilterBar.vue");
const source = () => readFileSync(componentPath, "utf8");

describe("KeywordFilterBar", () => {
  it("keeps status as a permanently visible segmented control", () => {
    // statusFilter defaults to "active", so the page filters on first load.
    // Hiding that control turns a silent default into "my keywords are gone".
    expect(source()).toContain("statusOptions");
    expect(source()).toContain("update:status");
    expect(source()).not.toContain("PopoverTrigger>Status");
  });

  it("moves group, device and frequency into a popover", () => {
    const text = source();
    expect(text).toContain("PopoverContent");
    expect(text).toContain("update:group");
    expect(text).toContain("update:device");
    expect(text).toContain("update:frequency");
  });

  it("badges the popover trigger with the number of active filters", () => {
    expect(source()).toContain("activeFilterCount");
  });

  it("renders a removable chip per active popover filter", () => {
    expect(source()).toContain("filterBar.chipGroup");
    expect(source()).toContain("filterBar.chipDevice");
    expect(source()).toContain("filterBar.chipFrequency");
    expect(source()).toContain("filterBar.removeFilter");
  });

  it("does not render a chip for status", () => {
    // Status already has a permanently visible control; a chip would be a
    // second representation of the same state.
    expect(source()).not.toContain("chipStatus");
  });

  it("surfaces the filtered count and the measurement age", () => {
    expect(source()).toContain("filterBar.countOfTotal");
    expect(source()).toContain("filterBar.lastMeasured");
  });

  it("offers a reset for all popover filters at once", () => {
    expect(source()).toContain("filterBar.resetAll");
    expect(source()).toContain('emit("reset")');
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm run test:unit -- app/components/app/KeywordFilterBar.test.ts`
Expected: FAIL — file does not exist.

- [ ] **Step 4: Implement the component**

Create `app/components/app/KeywordFilterBar.vue`:

```vue
<script setup lang="ts">
import { computed } from "vue";

type StatusFilter = "active" | "paused" | "all";
type DeviceFilter = "all" | "desktop" | "mobile";
type FrequencyFilter = "all" | "low" | "medium" | "high";

const props = defineProps<{
  search: string;
  status: StatusFilter;
  group: string;
  device: DeviceFilter;
  frequency: FrequencyFilter;
  groups: { id: string; name: string }[];
  visibleCount: number;
  totalCount: number;
  lastMeasuredAt: string | null;
}>();

const emit = defineEmits<{
  "update:search": [value: string];
  "update:status": [value: StatusFilter];
  "update:group": [value: string];
  "update:device": [value: DeviceFilter];
  "update:frequency": [value: FrequencyFilter];
  reset: [];
}>();

const { t } = useI18n();

const statusOptions = computed(() => [
  {
    value: "active" as const,
    label: t("serp.keywordsPage.statusFilterActive"),
  },
  {
    value: "paused" as const,
    label: t("serp.keywordsPage.statusFilterPaused"),
  },
  { value: "all" as const, label: t("serp.keywordsPage.statusFilterAll") },
]);

const groupOptions = computed(() => [
  { value: "all", label: t("serp.keywordsPage.groupFilterAll") },
  { value: "ungrouped", label: t("serp.keywordsPage.groupFilterUngrouped") },
  ...props.groups.map((group) => ({ value: group.id, label: group.name })),
]);

const deviceOptions = computed(() => [
  { value: "all", label: t("serp.keywordsPage.filterBar.deviceAll") },
  { value: "desktop", label: t("serp.device.desktop") },
  { value: "mobile", label: t("serp.device.mobile") },
]);

const frequencyOptions = computed(() => [
  { value: "all", label: t("serp.keywordsPage.filterBar.frequencyAll") },
  { value: "low", label: t("serp.keywordsPage.frequencyLabels.low") },
  { value: "medium", label: t("serp.keywordsPage.frequencyLabels.medium") },
  { value: "high", label: t("serp.keywordsPage.frequencyLabels.high") },
]);

const labelFor = (options: { value: string; label: string }[], value: string) =>
  options.find((option) => option.value === value)?.label ?? value;

// Status is deliberately excluded: it has its own always-visible control, so
// counting it here would badge the popover for a filter the popover does not
// contain.
const activeFilterCount = computed(
  () =>
    (props.group === "all" ? 0 : 1) +
    (props.device === "all" ? 0 : 1) +
    (props.frequency === "all" ? 0 : 1),
);

const relativeTime = new Intl.RelativeTimeFormat("de-DE", { numeric: "auto" });

const lastMeasuredLabel = computed(() => {
  if (!props.lastMeasuredAt) {
    return t("serp.keywordsPage.filterBar.neverMeasured");
  }
  const then = new Date(props.lastMeasuredAt).getTime();
  if (Number.isNaN(then)) {
    return t("serp.keywordsPage.filterBar.neverMeasured");
  }
  const days = Math.round((then - Date.now()) / 86_400_000);
  return t("serp.keywordsPage.filterBar.lastMeasured", {
    relative: relativeTime.format(days, "day"),
  });
});
</script>

<template>
  <div class="space-y-2">
    <div class="flex flex-wrap items-center gap-2">
      <div class="relative">
        <label for="keywords-search" class="sr-only">{{
          t("serp.keywordsPage.searchPlaceholder")
        }}</label>
        <Icon
          name="lucide:search"
          class="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <input
          id="keywords-search"
          :value="search"
          type="search"
          :placeholder="t('serp.keywordsPage.searchPlaceholder')"
          class="h-8 w-64 rounded-sm border border-border bg-secondary py-1.5 pl-8 pr-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
          @input="
            emit('update:search', ($event.target as HTMLInputElement).value)
          "
        />
      </div>

      <div
        class="flex h-8 overflow-hidden rounded-sm border border-border"
        role="group"
        :aria-label="t('serp.keywordsPage.statusFilterLabel')"
      >
        <button
          v-for="option in statusOptions"
          :key="option.value"
          type="button"
          class="px-3 text-xs transition-colors first:border-l-0 border-l border-border"
          :class="
            status === option.value
              ? 'bg-primary font-medium text-primary-foreground'
              : 'bg-secondary text-muted-foreground hover:text-foreground'
          "
          :aria-pressed="status === option.value"
          @click="emit('update:status', option.value)"
        >
          {{ option.label }}
        </button>
      </div>

      <Popover>
        <PopoverTrigger
          class="flex h-8 items-center gap-1.5 rounded-sm border border-border bg-secondary px-2.5 text-xs text-foreground"
        >
          <Icon
            name="lucide:sliders-horizontal"
            class="size-3.5"
            aria-hidden="true"
          />
          {{ t("serp.keywordsPage.filterBar.filters") }}
          <span
            v-if="activeFilterCount > 0"
            class="rounded-full bg-primary px-1.5 text-[10px] font-bold text-primary-foreground"
            >{{ activeFilterCount }}</span
          >
        </PopoverTrigger>
        <PopoverContent align="start" class="w-64 space-y-3 p-3">
          <AppPrototypeSelectFilter
            :label="t('serp.keywordsPage.groupFilterLabel')"
            :model-value="group"
            :options="groupOptions"
            @update:model-value="emit('update:group', $event)"
          />
          <AppPrototypeSelectFilter
            :label="t('serp.keywordsPage.filterBar.deviceLabel')"
            :model-value="device"
            :options="deviceOptions"
            @update:model-value="emit('update:device', $event as DeviceFilter)"
          />
          <AppPrototypeSelectFilter
            :label="t('serp.keywordsPage.filterBar.frequencyLabel')"
            :model-value="frequency"
            :options="frequencyOptions"
            @update:model-value="
              emit('update:frequency', $event as FrequencyFilter)
            "
          />
        </PopoverContent>
      </Popover>

      <div class="ml-auto text-xs text-muted-foreground">
        {{
          t("serp.keywordsPage.filterBar.countOfTotal", {
            visible: visibleCount,
            total: totalCount,
          })
        }}
        · {{ lastMeasuredLabel }}
      </div>
    </div>

    <div
      v-if="activeFilterCount > 0"
      class="flex flex-wrap items-center gap-1.5"
    >
      <button
        v-if="group !== 'all'"
        type="button"
        class="flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-0.5 text-[11px] text-foreground"
        :aria-label="t('serp.keywordsPage.filterBar.removeFilter')"
        @click="emit('update:group', 'all')"
      >
        {{
          t("serp.keywordsPage.filterBar.chipGroup", {
            value: labelFor(groupOptions, group),
          })
        }}
        <Icon name="lucide:x" class="size-3" aria-hidden="true" />
      </button>
      <button
        v-if="device !== 'all'"
        type="button"
        class="flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-0.5 text-[11px] text-foreground"
        :aria-label="t('serp.keywordsPage.filterBar.removeFilter')"
        @click="emit('update:device', 'all')"
      >
        {{
          t("serp.keywordsPage.filterBar.chipDevice", {
            value: labelFor(deviceOptions, device),
          })
        }}
        <Icon name="lucide:x" class="size-3" aria-hidden="true" />
      </button>
      <button
        v-if="frequency !== 'all'"
        type="button"
        class="flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-0.5 text-[11px] text-foreground"
        :aria-label="t('serp.keywordsPage.filterBar.removeFilter')"
        @click="emit('update:frequency', 'all')"
      >
        {{
          t("serp.keywordsPage.filterBar.chipFrequency", {
            value: labelFor(frequencyOptions, frequency),
          })
        }}
        <Icon name="lucide:x" class="size-3" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="px-1 text-[11px] text-primary hover:underline"
        @click="emit('reset')"
      >
        {{ t("serp.keywordsPage.filterBar.resetAll") }}
      </button>
    </div>
  </div>
</template>
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm run test:unit -- app/components/app/KeywordFilterBar.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add app/components/app/KeywordFilterBar.vue app/components/app/KeywordFilterBar.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): rebuild the keywords filter bar around its default

statusFilter defaults to active, so the page filters on first load
without saying so. Status therefore keeps a permanently visible
segmented control while group, device and frequency move to a popover.

Set filters report themselves as removable chips, and a visible/total
counter makes the silent default legible without removing it."
```

---

### Task 11: Wire the page

Composition only. Every behaviour lands here that the components cannot own: the delta column's visibility, the volume-descending pre-sort, the bulk-frequency confirmation, and the removal of the four constant columns.

**Files:**

- Modify: `app/pages/project/[project]/serp-tracking/keywords/index.vue`
- Test: `app/pages/project-serp-keywords-management.test.ts`

**Interfaces:**

- Consumes: everything produced by Tasks 1–10.

- [ ] **Step 1: Write the failing tests**

Replace the two stale blocks in `app/pages/project-serp-keywords-management.test.ts`
— `it("surfaces the ranking URL and a cannibalization signal per keyword")` and
`it("supports sorting by position")` — and append the rest:

```ts
it("renders the ranking page title alongside its path", () => {
  expect(source).toContain("AppRankingPageCell");
  expect(source).toContain("rankingTitle");
  expect(source).toContain("cannibalizationUrls");
});

it("distinguishes not-listed from not-measured in the rank column", () => {
  expect(source).toContain("AppKeywordRankCell");
  expect(source).toContain(":pending=");
});

it("shows the leading tracked competitor per keyword", () => {
  expect(source).toContain("AppKeywordCompetitorCell");
  expect(source).toContain("competitors");
});

it("drops the four columns that carry the same value on every row", () => {
  expect(source).not.toContain('key: "device"');
  expect(source).not.toContain('key: "frequency"');
  expect(source).not.toContain('key: "status"');
  expect(source).not.toContain('key: "lastMeasured"');
});

it("hides the delta column until a second measurement exists", () => {
  // change needs two measured days; until then the column can only render
  // dashes. Evaluated across all loaded keywords, not the filtered subset,
  // so filtering does not reflow every column width.
  expect(source).toContain("hasAnyChange");
  expect(source).toContain("data.value.keywords.some");
});

it("defaults to rank ascending with volume descending as the tiebreak", () => {
  expect(source).toContain("initialSort");
  expect(source).toContain('columnKey: "position"');
  expect(source).toContain("byVolumeDesc");
});

it("keeps never-measured keywords out of the ranking entirely", () => {
  expect(source).toContain("row-sorts-last");
});

it("sorts the rank column on a numeric key, not on its label", () => {
  expect(source).toContain("sort-value-for");
  expect(source).toContain("UNRANKED_SORT_VALUE");
});

it("navigates via a real anchor instead of a row click handler", () => {
  expect(source).toContain("row-href");
  expect(source).not.toContain(":row-to");
});

it("marks mobile keywords so device duplicates stay distinguishable", () => {
  // serp_keywords is unique on (keyword, location, language, device), so the
  // same keyword can appear twice in one project.
  expect(source).toContain('device === "mobile"');
});

it("badges paused keywords only when the status filter can show them", () => {
  expect(source).toContain("showsPausedBadge");
});

it("confirms a bulk frequency write by switching to that frequency filter", () => {
  expect(source).toContain("frequencyFilter.value = fetchFrequency");
});

it("uses the rebuilt filter bar", () => {
  expect(source).toContain("AppKeywordFilterBar");
  expect(source).not.toContain("AppPrototypeToolbar");
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm run test:unit -- app/pages/project-serp-keywords-management.test.ts`
Expected: FAIL — the new assertions fail against the current page.

- [ ] **Step 3: Rewrite the script block**

Replace everything in `<script setup>` from `const search = ref("");` down to the
end of the block with:

```ts
const search = ref("");
const statusFilter = ref<"active" | "paused" | "all">("active");
const groupFilter = ref<string>("all");
const deviceFilter = ref<"all" | "desktop" | "mobile">("all");
const frequencyFilter = ref<"all" | "low" | "medium" | "high">("all");

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: t("serp.keywordsPage.title") },
]);

// A rank the table can sort numerically without the cell having to render it.
// Above any real position, so unlisted keywords land after every ranked one.
const UNRANKED_SORT_VALUE = 100_000;

const byVolumeDesc = (a: TrackedKeywordDto, b: TrackedKeywordDto) =>
  (b.searchVolume ?? 0) - (a.searchVolume ?? 0);

const visibleKeywords = computed(() => {
  const term = search.value.trim().toLowerCase();
  let rows = term
    ? data.value.keywords.filter((k) => k.keyword.toLowerCase().includes(term))
    : data.value.keywords;

  if (statusFilter.value === "active") rows = rows.filter((k) => k.active);
  if (statusFilter.value === "paused") rows = rows.filter((k) => !k.active);

  if (groupFilter.value === "ungrouped") {
    rows = rows.filter((k) => k.groupId === null);
  } else if (groupFilter.value !== "all") {
    rows = rows.filter((k) => k.groupId === groupFilter.value);
  }

  if (deviceFilter.value !== "all") {
    rows = rows.filter((k) => k.device === deviceFilter.value);
  }

  if (frequencyFilter.value !== "all") {
    rows = rows.filter((k) => k.fetchFrequency === frequencyFilter.value);
  }

  // Pre-sorting here is what gives the table its secondary sort: the sort in
  // AppPrototypeDataTable is stable, so this order survives as the tiebreak
  // whenever the active sort column produces a draw.
  return [...rows].sort(byVolumeDesc);
});

// Evaluated across every loaded keyword rather than the filtered subset, so
// filtering never adds or removes a column and reflows the whole table.
const hasAnyChange = computed(() =>
  data.value.keywords.some((k) => k.change !== null),
);

const latestMeasuredAt = computed(() => {
  const stamps = data.value.keywords
    .map((k) => k.lastMeasuredAt)
    .filter((value): value is string => value !== null);
  return stamps.length > 0 ? stamps.sort().at(-1)! : null;
});

// A badge is only informative where the filter admits both states. Under the
// default "active" filter it would be identical on every row.
const showsPausedBadge = computed(() => statusFilter.value !== "active");

// Keyed on what the project tracks, not on what ranks. A project tracking five
// competitors none of which rank anywhere still gets the column — an absent
// column would read as a missing feature rather than as "no overlap".
const hasCompetitors = computed(() =>
  data.value.keywords.some((k) => k.competitors.tracked > 0),
);

const keywordColumns = computed(() => [
  {
    key: "select",
    label: "",
    ariaLabel: t("serp.keywordsPage.columns.select"),
  },
  { key: "keyword", label: t("serp.keywordsPage.columns.keyword") },
  {
    key: "position",
    label: t("serp.keywordsPage.columns.position"),
    align: "right" as const,
  },
  ...(hasAnyChange.value
    ? [
        {
          key: "change",
          label: t("serp.keywordsPage.columns.change"),
          align: "right" as const,
        },
      ]
    : []),
  {
    key: "volume",
    label: t("serp.keywordsPage.columns.volume"),
    align: "right" as const,
  },
  { key: "rankingPage", label: t("serp.keywordsPage.columns.rankingPage") },
  ...(hasCompetitors.value
    ? [{ key: "competitor", label: t("serp.keywordsPage.columns.competitor") }]
    : []),
  { key: "features", label: t("serp.keywordsPage.columns.serpFeatures") },
]);

function rowFor(k: TrackedKeywordDto) {
  return {
    id: k.id,
    select: "",
    keyword: k.keyword,
    device: k.device,
    active: k.active,
    pending: k.pending,
    position: k.position,
    change: k.change,
    volume: k.searchVolume,
    rankingUrl: k.rankingUrl,
    rankingTitle: k.rankingTitle,
    cannibalizationUrls: k.cannibalizationUrls,
    competitors: k.competitors,
    features: k.features,
  };
}

const keywordRows = computed(() => visibleKeywords.value.map(rowFor));

function rowHref(row: Record<string, unknown>) {
  return localePath(
    `/project/${projectId}/serp-tracking/rankings/${row.id as string}`,
  );
}

function sortValueFor(row: Record<string, unknown>, columnKey: string) {
  if (columnKey !== "position") return undefined;
  // Sorting the label would put "nicht gelistet" ahead of every number.
  return (row.position as number | null) ?? UNRANKED_SORT_VALUE;
}

// Not a bad result, a missing one — it stays out of the ranking in both
// directions rather than winning or losing the sort.
function rowSortsLast(row: Record<string, unknown>) {
  return row.pending === true;
}

const selectedIds = ref<string[]>([]);

const allVisibleSelected = computed(
  () =>
    visibleKeywords.value.length > 0 &&
    selectedIds.value.length === visibleKeywords.value.length,
);

function toggleRow(id: string) {
  selectedIds.value = selectedIds.value.includes(id)
    ? selectedIds.value.filter((x) => x !== id)
    : [...selectedIds.value, id];
}

function toggleAllVisible() {
  selectedIds.value = allVisibleSelected.value
    ? []
    : visibleKeywords.value.map((k) => k.id);
}

// Rows can leave the visible set when a filter changes; a selection the user
// can no longer see must not silently receive a bulk write.
watch(visibleKeywords, (rows) => {
  const visible = new Set(rows.map((k) => k.id));
  selectedIds.value = selectedIds.value.filter((id) => visible.has(id));
});

function resetPopoverFilters() {
  groupFilter.value = "all";
  deviceFilter.value = "all";
  frequencyFilter.value = "all";
}

type BulkStatus =
  | { kind: "error" }
  | { kind: "none-updated" }
  | { kind: "group-rule-matched"; count: number };

const bulkStatus = ref<BulkStatus | null>(null);

const bulkStatusMessage = computed(() => {
  const status = bulkStatus.value;
  if (!status) return null;
  if (status.kind === "error")
    return t("serp.keywordsPage.bulkBar.errorUpdate");
  if (status.kind === "none-updated")
    return t("serp.keywordsPage.bulkBar.noneUpdated");
  return t("serp.keywordsPage.bulkBar.groupStillAssigned", {
    count: status.count,
  });
});

async function bulkPost(path: string, body: Record<string, unknown>) {
  const ids = selectedIds.value;
  bulkStatus.value = null;
  try {
    const result = await $fetch<{ ok: boolean; updated: number }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${path}`,
      { method: "POST", body: { ids, ...body } },
    );
    selectedIds.value = [];
    await refresh();

    if (result.updated === 0) {
      bulkStatus.value = { kind: "none-updated" };
      return;
    }

    // "Remove group" only clears a manual pin — a keyword whose group is
    // resolved by a matching rule (see resolveTrackedKeywordGroup) reverts to
    // that same group right after refresh(). Surface how many of the
    // targeted keywords that happened to, distinct from a plain success.
    if (path === "bulk-group" && body.groupId === null) {
      const stillGrouped = data.value.keywords.filter(
        (k) => ids.includes(k.id) && k.groupId !== null,
      ).length;
      if (stillGrouped > 0) {
        bulkStatus.value = { kind: "group-rule-matched", count: stillGrouped };
      }
    }
  } catch {
    bulkStatus.value = { kind: "error" };
  }
}

const onBulkGroup = (groupId: string | null) =>
  bulkPost("bulk-group", { groupId });
const onBulkTargetPage = (targetPageId: string | null) =>
  bulkPost("bulk-target-page", { targetPageId });
const onBulkActive = (active: boolean) => bulkPost("bulk-active", { active });

// Frequency has no column any more, so a bulk write would otherwise land
// unseen. Switching the filter to the written value makes the result visible.
async function onBulkFrequency(fetchFrequency: SerpFetchFrequency) {
  await bulkPost("bulk-frequency", { fetchFrequency });
  if (bulkStatus.value === null) {
    frequencyFilter.value = fetchFrequency;
  }
}
```

Delete the now-unused `sortedByPosition`, `formatLastMeasured`, `relativeTime`,
`filtered`, `statusFilterOptions` and the `NullableNumber` type alias if no
longer referenced. Keep every `useAsyncData` call and the `useProjectEvents`
watcher untouched.

- [ ] **Step 4: Rewrite the template**

Replace the `<template>` block:

```vue
<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader
      :title="$t('serp.keywordsPage.title')"
      :crumbs="crumbs"
    >
      <template #actions>
        <AppTrackKeywordDialog :project-id="projectId" @tracked="refresh" />
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-4">
      <AppKeywordFilterBar
        v-model:search="search"
        v-model:status="statusFilter"
        v-model:group="groupFilter"
        v-model:device="deviceFilter"
        v-model:frequency="frequencyFilter"
        :groups="groupsData.groups"
        :visible-count="visibleKeywords.length"
        :total-count="data.keywords.length"
        :last-measured-at="latestMeasuredAt"
        @reset="resetPopoverFilters"
      />

      <p
        v-if="bulkStatusMessage"
        :role="bulkStatus?.kind === 'error' ? 'alert' : 'status'"
        :class="
          bulkStatus?.kind === 'error'
            ? 'text-xs text-destructive'
            : 'text-xs text-muted-foreground'
        "
      >
        {{ bulkStatusMessage }}
      </p>

      <AppKeywordBulkActionBar
        v-if="selectedIds.length > 0"
        :count="selectedIds.length"
        :groups="groupsData.groups"
        :pages="pageOptions.pages"
        @assign-group="onBulkGroup"
        @assign-target-page="onBulkTargetPage"
        @set-frequency="onBulkFrequency"
        @set-active="onBulkActive"
        @clear="selectedIds = []"
      />

      <div class="prototype-card overflow-hidden">
        <AppPrototypeDataTable
          :columns="keywordColumns"
          :rows="keywordRows"
          :row-href="rowHref"
          link-column-key="keyword"
          :sort-value-for="sortValueFor"
          :row-sorts-last="rowSortsLast"
          :initial-sort="{ columnKey: 'position', direction: 'asc' }"
          :empty-text="$t('serp.keywordsPage.empty')"
        >
          <template #cell-select="{ row }">
            <input
              type="checkbox"
              :checked="selectedIds.includes(row.id as string)"
              :aria-label="row.keyword as string"
              class="relative z-10 size-4 rounded border-border"
              @click.stop
              @change="toggleRow(row.id as string)"
            />
          </template>
          <template #cell-keyword="{ row }">
            <span class="flex items-center gap-1.5">
              <span class="font-medium text-foreground">{{ row.keyword }}</span>
              <Icon
                v-if="row.device === 'mobile'"
                name="lucide:smartphone"
                class="size-3 shrink-0 text-muted-foreground"
                :title="$t('serp.device.mobile')"
              />
              <span
                v-if="showsPausedBadge && row.active === false"
                class="rounded-full border border-border px-1.5 text-[10px] text-muted-foreground"
                >{{ $t("serp.keywordsPage.statusFilterPaused") }}</span
              >
            </span>
          </template>
          <template #cell-position="{ row }">
            <AppKeywordRankCell
              :position="row.position as number | null"
              :pending="row.pending as boolean"
            />
          </template>
          <template #cell-change="{ row }">
            <AppRankDeltaCell :change="row.change as number | null" />
          </template>
          <template #cell-volume="{ row }">
            <AppSearchVolumeCell :volume="row.volume as number | null" />
          </template>
          <template #cell-rankingPage="{ row }">
            <AppRankingPageCell
              :url="row.rankingUrl as string | null"
              :title="row.rankingTitle as string | null"
              :cannibalization-urls="row.cannibalizationUrls as string[]"
            />
          </template>
          <template #cell-competitor="{ row }">
            <AppKeywordCompetitorCell
              :summary="row.competitors as TrackedKeywordCompetitorSummary"
            />
          </template>
          <template #cell-features="{ row }">
            <AppKeywordSerpFeatureCell
              :features="row.features as SerpFeatureFlag[]"
            />
          </template>
        </AppPrototypeDataTable>
      </div>
    </section>
  </div>
</template>
```

Update the type imports at the top of `<script setup>`:

```ts
import type {
  SerpFeatureFlag,
  TrackedKeywordCompetitorSummary,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
```

The `select` and `keyword` columns both need `toggleAllVisible` to stay
reachable: keep the select-all control by adding it to the `select` column
header — pass `ariaLabel` as before and render the checkbox in a
`#cell-select` slot only. The select-all checkbox moves into the bulk bar area
by leaving `toggleAllVisible` bound to a control above the table:

```html
<label class="flex w-fit items-center gap-1.5 text-xs text-muted-foreground">
  <input
    type="checkbox"
    :checked="allVisibleSelected"
    class="size-4 rounded border-border"
    @change="toggleAllVisible"
  />
  {{ $t("serp.keywordsPage.selectAllVisible") }}
</label>
```

Place it directly above the `prototype-card` div.

- [ ] **Step 5: Add the two new column labels to i18n**

In `i18n/locales/de.ts`, inside `serp.keywordsPage.columns`:

```ts
        rankingPage: "Rankende Seite",
        competitor: "Competitor",
        serpFeatures: "SERP",
```

In `i18n/locales/en.ts`, inside `serp.keywordsPage.columns`:

```ts
        rankingPage: "Ranking page",
        competitor: "Competitor",
        serpFeatures: "SERP",
```

And the hint the spec names in §9, inside `serp.keywordsPage` in `de.ts`:

```ts
      deltaColumn: {
        pendingSecondMeasurement:
          "Veränderung ab der zweiten Messung verfügbar",
      },
```

In `en.ts`:

```ts
      deltaColumn: {
        pendingSecondMeasurement: "Change available from the second measurement",
      },
```

A silently absent column teaches the reader nothing. Render the hint next to
the count line, directly after the `AppKeywordFilterBar` in the template:

```html
<p v-if="!hasAnyChange" class="text-xs text-muted-foreground">
  {{ $t("serp.keywordsPage.deltaColumn.pendingSecondMeasurement") }}
</p>
```

Add the matching assertion to `app/pages/project-serp-keywords-management.test.ts`:

```ts
it("explains the absent delta column instead of hiding it silently", () => {
  expect(source).toContain("deltaColumn.pendingSecondMeasurement");
});
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `npm run test:unit -- app/pages/project-serp-keywords-management.test.ts`
Expected: PASS

- [ ] **Step 7: Run the full unit suite and typecheck**

Run: `npm run test:unit && npm run typecheck`
Expected: PASS, no type errors. `app/pages/project-serp-keywords-sse-refresh.test.ts` also reads this page — if it asserts on removed identifiers, update those assertions to the new equivalents rather than deleting the tests.

- [ ] **Step 8: Verify in the running app**

Run the dev server and open
`/project/<projectId>/serp-tracking/keywords`. Confirm by eye:

1. Seven columns; no Gerät, Häufigkeit, Status or Zuletzt gemessen.
2. No Δ column while only one measurement exists.
3. Unlisted keywords read "nicht gelistet", not "—".
4. Cmd-click on a keyword opens the detail page in a new tab.
5. The ↗ in the ranking page cell opens the live page, not the detail page.
6. Setting a group in the popover produces a chip and bumps the trigger badge.

- [ ] **Step 9: Commit**

```bash
git add app/pages/project/[project]/serp-tracking/keywords/index.vue app/pages/project-serp-keywords-management.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): rebuild the keywords table around what varies

Eleven columns become seven. Device, frequency, status and last-measured
carried the same value on every row and become filters; the ranking page
title and per-keyword competitor context take their place.

The delta column appears only once a second measurement exists, judged
across all loaded keywords so filtering never reflows the table. Rank
sorts on a numeric key rather than its own label, never-measured rows
stay out of the ranking in both directions, and volume descending
survives as the tiebreak through the table's stable sort.

Bulk frequency writes now switch the frequency filter to the written
value, so a write that no longer has a column stays verifiable."
```

---

### Task 12: Remove the dead i18n keys and verify the whole branch

**Files:**

- Modify: `i18n/locales/de.ts`, `i18n/locales/en.ts`

- [ ] **Step 1: Confirm each candidate key is unreferenced**

Run each of these; every one must return no hits outside the locale files:

```bash
grep -rn "columns.device" app server shared --include="*.vue" --include="*.ts"
grep -rn "columns.frequency" app server shared --include="*.vue" --include="*.ts"
grep -rn "columns.status" app server shared --include="*.vue" --include="*.ts"
grep -rn "columns.lastMeasured" app server shared --include="*.vue" --include="*.ts"
grep -rn "columns.rankingUrl" app server shared --include="*.vue" --include="*.ts"
grep -rn "columns.features" app server shared --include="*.vue" --include="*.ts"
grep -rn "keywordsPage.neverMeasured" app server shared --include="*.vue" --include="*.ts"
grep -rn "groupFilterLabel\|statusFilterLabel" app server shared --include="*.vue" --include="*.ts"
```

`groupFilterLabel` and `statusFilterLabel` are still used by
`AppKeywordFilterBar` — leave those two in place. Remove only keys with zero
hits.

**A zero-hit grep does not prove a key is dead.** This codebase builds i18n
paths dynamically — the page interpolates
``t(`serp.keywordsPage.frequencyLabels.${k.fetchFrequency}`)``, so
`grep "frequencyLabels.low"` returns nothing while the key is very much live.
Before deleting anything, also grep for the **parent path** and confirm no
template literal builds it:

```bash
grep -rn 'keywordsPage\.\(columns\|frequencyLabels\)' app server shared --include="*.vue" --include="*.ts" | grep '\${'
```

Expected: no hits for any group you are about to delete. If a template literal
does build the path, keep every key under it — `frequencyLabels` is such a
group and must survive: `AppKeywordFilterBar` reads all four of its entries.

- [ ] **Step 2: Delete the unreferenced keys**

Remove the confirmed-dead entries from `serp.keywordsPage.columns` and
`serp.keywordsPage` in **both** `i18n/locales/de.ts` and
`i18n/locales/en.ts`. Keep `columns.select`, `columns.keyword`,
`columns.position`, `columns.change`, `columns.volume`, `columns.rankingPage`,
`columns.competitor`, `columns.serpFeatures`.

- [ ] **Step 3: Verify the two locale files stayed in sync**

Run: `npm run typecheck`
Expected: no errors. The locale files are typed against each other, so a key
removed from one but not the other fails here.

- [ ] **Step 4: Full verification**

```bash
npm run test:unit
npm run test:integration:batched
npm run lint
npm run typecheck
```

Expected: both suites green, lint clean, no type errors. Report the actual
output of each command; do not claim success without it.

The integration run is not optional here. Tasks 1 and 3 changed a DTO that four
characterization snapshots serialise, and `npm run test:unit` does not execute
those files.

- [ ] **Step 5: Confirm the ten other data-table callers still work**

The additive props were chosen so no other page needs edits. Verify that held:

```bash
git diff --name-only main...HEAD -- app/pages | grep -v 'serp-tracking/keywords'
```

Expected: no output. Any page listed here means a supposedly additive change
was not additive — investigate before finishing.

- [ ] **Step 6: Commit**

```bash
git add i18n/locales/de.ts i18n/locales/en.ts
git commit -m "chore(i18n): drop the keys the keywords table no longer uses

The four constant columns and the standalone ranking-URL column are
gone, so their labels have no consumer left."
```

---

## Self-Review

**Spec coverage:**

| Spec section                       | Task                                 |
| ---------------------------------- | ------------------------------------ |
| 1 Spaltenmodell                    | 11                                   |
| 1 Mobile-Kennzeichnung             | 11                                   |
| 1 Δ gegen die geladene Menge       | 11                                   |
| 2 Leere Zustände                   | 6                                    |
| 3 Sortierung                       | 4 (mechanism), 11 (policy)           |
| 4 Filterleiste                     | 10                                   |
| 4 Status-Badge                     | 11                                   |
| 4 Häufigkeit-Feedback              | 11                                   |
| 5 `rankingTitle`                   | 1                                    |
| 5 Competitor-Felder                | 2, 3                                 |
| 5 Leerzustand Competitor-Zelle     | 8                                    |
| 5 Spalte entfällt ohne Competitors | 11                                   |
| 6 DataTable additiv                | 4, 5                                 |
| 6 Neue Zellkomponenten             | 6, 7, 8, 9, 10                       |
| 7 SERP-Features                    | 9                                    |
| 8 Kein KPI-Streifen                | 11 (counter line only, no KPI block) |
| 9 i18n                             | 6–11 (added), 12 (removed)           |
| 10 Tests                           | every task                           |

No spec requirement is unassigned.

**Type consistency:** `TrackedKeywordCompetitorSummary` is declared once in
`shared/types/serp-rankings.ts` (Task 3) and re-exported from
`keyword-competitors.ts`; Task 2 declares it locally and Task 3 replaces that
declaration with the re-export, which is called out explicitly in Task 3 Step 3.
`summarizeKeywordCompetitors` keeps the same signature in Tasks 2, 3 and 8.
`rowHref` / `linkColumnKey` / `sortValueFor` / `rowSortsLast` / `initialSort`
are named identically in Tasks 4, 5 and 11.

**Known ordering constraint:** Task 3 depends on Task 2, Task 11 depends on
Tasks 1–10. Tasks 6–10 are independent of each other and can run in parallel.
