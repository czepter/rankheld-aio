# Tracked Keyword Groups — Design

**Date:** 2026-07-19
**Status:** Approved
**Depends on:** `2026-07-19-tracked-keywords-page-design.md` (adds a "Gruppe" column to the keywords table built there)

## Goal

Replace the empty `serp-tracking/keywords/groups/index.vue` stub with a real grouping feature for tracked SERP keywords, mirroring the existing GSC query-group feature (`keyword_groups`/`keyword_group_rules`) but scoped to `tracked_keywords`, with an added manual-override capability rule-based grouping doesn't have today.

## Data model

Two new tables, mirroring `keyword_groups`/`keyword_group_rules` exactly (see `server/db/schema.postgres.ts:820-859`):

```ts
export const trackedKeywordGroups = pgTable(
  "tracked_keyword_groups",
  {
    ...idColumns("tracked_keyword_groups"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    ...timestamps,
  },
  (table) => ({
    projectNameUnique: uniqueIndex(
      "tracked_keyword_groups_project_name_unique",
    ).on(table.projectId, table.name),
    projectIdx: index("tracked_keyword_groups_project_idx").on(table.projectId),
  }),
);

export const trackedKeywordGroupRules = pgTable(
  "tracked_keyword_group_rules",
  {
    ...idColumns("tracked_keyword_group_rules"),
    groupId: integer("group_id")
      .notNull()
      .references(() => trackedKeywordGroups.id, { onDelete: "cascade" }),
    mode: text("mode").notNull(),
    term: text("term").notNull(),
    normalizedTerm: text("normalized_term").notNull(),
    ...timestamps,
  },
  (table) => ({
    groupModeTermUnique: uniqueIndex(
      "tracked_keyword_group_rules_group_mode_term_unique",
    ).on(table.groupId, table.mode, table.normalizedTerm),
    groupIdx: index("tracked_keyword_group_rules_group_idx").on(table.groupId),
  }),
);
```

Plus one nullable FK column added to the existing `tracked_keywords` table:

```ts
groupId: integer("group_id").references(() => trackedKeywordGroups.id, { onDelete: "set null" }),
```

`groupId = null` → the keyword's effective group is computed at read time from rule matching (first matching group wins, by group `createdAt` ascending — same tie-break convention as `keyword-group-match.ts` uses for GSC groups). `groupId` set → manual pin, takes priority over rule matching, ignored by the rule matcher.

### Migration

Hand-authored SQL migration `server/db/migrations/postgres/0025_tracked_keyword_groups.sql` (idx 25 in `meta/_journal.json`, tag `0025_tracked_keyword_groups`, `breakpoints: true`), following the exact style of `0024_serp_rank_tracker.sql`: `CREATE TABLE IF NOT EXISTS` for both new tables, `ALTER TABLE tracked_keywords ADD COLUMN IF NOT EXISTS group_id integer` for the FK column, idempotent `DO $$ ... EXCEPTION WHEN duplicate_object ...` blocks for all FK constraints, indexes last. Not a hypertable — plain relational tables.

## Matching logic

Reuse `shared/utils/keyword-group-match.ts` as-is — it's already generic over `{ mode, term, normalizedTerm }` rows and doesn't know about GSC specifically. New server util `server/utils/tracked-keyword-groups.ts` (new file) with:

- `resolveTrackedKeywordGroup(keyword: { groupId: number | null; normalizedKeyword: string }, groups: TrackedKeywordGroupWithRules[]): TrackedKeywordGroupWithRules | null` — manual override first, else `queryMatchesRuleNodes` per group in creation order.
- `listTrackedKeywordGroupDtos(projectId)` — returns groups with `keywordCount` and `avgPosition` (computed by joining `tracked_keywords` + resolving each keyword's effective group in application code, then aggregating — no new SQL aggregation needed given expected small keyword counts per project).

## Backend endpoints

`server/api/projects/[cuid]/tracked-keyword-groups/`:

- `GET /` → `{ groups: TrackedKeywordGroupDto[] }` (`id, name, keywordCount, avgPosition, rules`).
- `POST /` → body `{ name: string; rules: KeywordGroupRuleInput[] }` (reuse the existing `KeywordGroupRuleInput` type from `shared/types` if project-agnostic, else a sibling type in `shared/types/serp-rankings.ts`). Creates group + rule rows.
- `GET /[groupId]` → group detail + its resolved keyword list (union of rule-matched + manually-pinned, `TrackedKeywordDto[]`).
- `PATCH /[groupId]` → update name/rules (replace all rule rows).
- `DELETE /[groupId]` → deletes group + rules; `tracked_keywords.groupId` referencing it is set null via `ON DELETE SET NULL` (keywords fall back to rule-matching against remaining groups, or ungrouped).

Extend `PATCH /api/projects/[cuid]/tracked-keywords/[id]` (from the keywords-page spec) to also accept `groupId?: string | null` (cuid, resolved to internal id) for manual assignment/override.

## Frontend

### `serp-tracking/keywords/groups/index.vue` (rewrite from stub)

Card grid, one card per group: name, keyword count, avg position. "+ Neue Gruppe" button opens a new `TrackedKeywordGroupForm.vue` component (new file, mirrors `KeywordGroupForm.vue` shape: name input, rule-tree builder, live match-count preview) which reuses `KeywordGroupRuleBuilderNode.vue` directly (rule modes/tree shape are identical). Card click navigates to detail.

### `serp-tracking/keywords/groups/[groupId].vue` (new page)

Group name + rule summary at top, keyword table below (same columns as the main keywords page, filtered to this group), "Aus Gruppe entfernen" per row (PATCH `groupId: null` on that keyword — un-pins if it was manual, or if rule-matched it will simply re-match next load, so this action only makes sense for un-pinning manual assignments; rule-matched keywords need a rule edit instead — the row action is disabled/hidden for rule-matched (non-pinned) members).

### `serp-tracking/keywords/index.vue` (extend, from prior spec)

Add "Gruppe" column: shows resolved group name (rule-matched or manual, visually distinguished, e.g. manual = solid badge, rule-matched = outline badge) + a dropdown to manually assign/pin a group per keyword.

## Non-goals

- No nested/advanced rule-tree UI beyond what `KeywordGroupRuleBuilderNode.vue` already supports (reuse as-is, no new rule modes).
- No drag-and-drop reordering of groups.
- No bulk group assignment.

## Verification

- `pnpm typecheck` clean.
- Migration applies cleanly against a fresh DB (idempotent `IF NOT EXISTS`/`DO $$` blocks per convention).
- Tests: rule matching (reuses existing `keyword-group-match` test coverage conceptually, new tests for `resolveTrackedKeywordGroup`), endpoints (CRUD + manual override precedence over rules), groups index page (card rendering, empty state), group detail page (filtered list, remove-from-group only for manual pins).
- Full suite: no new failures vs baseline.
