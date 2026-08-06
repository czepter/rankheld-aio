# Page Groups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build canonical URL/title based page groups with persisted rules, API CRUD, aggregate metrics, and project UI.

**Architecture:** Page groups mirror keyword groups as a dedicated domain. Matching is pure shared TypeScript against canonical `ProjectPageRow` rows, while server utilities load persisted rules and reuse existing page aggregation before computing summaries.

**Tech Stack:** Nuxt 4, Vue 3, Drizzle/Postgres, Nitro server routes, Vitest, shared TypeScript modules.

---

### Task 1: Shared Page-Group Matcher And Types

**Files:**

- Create: `shared/utils/page-group-match.ts`
- Create: `shared/types/page-groups.ts`
- Test: `shared/utils/__tests__/page-group-match.test.ts`

- [ ] Add failing matcher tests covering URL/title fields, string modes, missing title, AND/OR/NOT trees, and cap behavior.
- [ ] Run `rtk pnpm vitest run shared/utils/__tests__/page-group-match.test.ts`; expect failure because the module does not exist.
- [ ] Implement `page-group-match.ts` with `PAGE_GROUP_RULE_FIELDS`, `PAGE_GROUP_RULE_MODES`, `PAGE_GROUP_EXPRESSION_MODE`, normalized rule parsing, `pageMatchesRuleNode`, and `filterPagesByRuleNodes`.
- [ ] Add `shared/types/page-groups.ts` DTOs for rule input, rule DTOs, summaries, detail response, and mutation/list responses.
- [ ] Re-run `rtk pnpm vitest run shared/utils/__tests__/page-group-match.test.ts`; expect pass.

### Task 2: Server Rule Validation And Storage Shape

**Files:**

- Modify: `server/db/schema.postgres.ts`
- Create: `server/db/migrations/postgres/0020_page_groups.sql`
- Create: `server/utils/page-group-rule-input.ts`
- Test: `server/utils/__tests__/page-group-rule-input.test.ts`

- [ ] Add failing tests for accepted fields/modes, rejected invalid fields, expression serialization, duplicate dropping, and empty-rule rejection.
- [ ] Run `rtk pnpm vitest run server/utils/__tests__/page-group-rule-input.test.ts`; expect failure because the utility does not exist.
- [ ] Add `pageGroups` and `pageGroupRules` tables to the Drizzle schema.
- [ ] Add SQL migration creating those tables, FK constraints, unique indexes, and lookup indexes.
- [ ] Implement `page-group-rule-input.ts` with Zod body validation and normalization into one `expr` row.
- [ ] Re-run `rtk pnpm vitest run server/utils/__tests__/page-group-rule-input.test.ts`; expect pass.

### Task 3: Server Page-Group Utilities

**Files:**

- Create: `server/utils/page-groups.ts`
- Test: `server/utils/__tests__/page-groups.test.ts`

- [ ] Add failing tests for loading rule records into DTOs and building group summaries from canonical page rows.
- [ ] Run `rtk pnpm vitest run server/utils/__tests__/page-groups.test.ts`; expect failure because the utility does not exist.
- [ ] Implement group record loaders, rule DTO conversion, `toPageGroupRuleNodes`, and summary/detail builders.
- [ ] Ensure summaries aggregate clicks, impressions, CTR, weighted average position, matched page count, capped flag, rule count, and best page.
- [ ] Re-run `rtk pnpm vitest run server/utils/__tests__/page-groups.test.ts`; expect pass.

### Task 4: Page-Group API Routes

**Files:**

- Create: `server/api/projects/[cuid]/page-groups/index.get.ts`
- Create: `server/api/projects/[cuid]/page-groups/index.post.ts`
- Create: `server/api/projects/[cuid]/page-groups/[groupId].get.ts`
- Create: `server/api/projects/[cuid]/page-groups/[groupId].put.ts`
- Create: `server/api/projects/[cuid]/page-groups/[groupId].delete.ts`

- [ ] Use existing project ownership resolution from keyword groups.
- [ ] List route returns `PageGroupListResponse`.
- [ ] Create/update routes validate `PageGroupRuleInput[]`, persist normalized rules, and return `PageGroupMutationResponse`.
- [ ] Detail route returns matching canonical pages and best page.
- [ ] Delete route removes the scoped group and returns `{ ok: true }`.

### Task 5: Page-Group UI

**Files:**

- Create: `app/components/app/PageGroupForm.vue`
- Create: `app/components/app/PageGroupRuleBuilderNode.types.ts`
- Create: `app/components/app/PageGroupRuleBuilderNode.vue`
- Create: `app/pages/project/[project]/pages/groups/index.vue`
- Create: `app/pages/project/[project]/pages/groups/[groupId].vue`
- Modify: `app/pages/project/[project]/pages/index.vue`

- [ ] Build a form equivalent to keyword groups with a field selector (`URL`, `Titel`) and mode selector.
- [ ] Preview matches against canonical pages returned by `useProjectData`.
- [ ] Add list and detail pages using page-group APIs and existing metric/table components.
- [ ] Add navigation from the Pages screen to page groups without changing keyword group navigation.
- [ ] Keep routes under `/project/:project/pages/groups`.

### Task 6: Verification

**Files:**

- All files above.

- [ ] Run targeted tests:
  - `rtk pnpm vitest run shared/utils/__tests__/page-group-match.test.ts`
  - `rtk pnpm vitest run server/utils/__tests__/page-group-rule-input.test.ts`
  - `rtk pnpm vitest run server/utils/__tests__/page-groups.test.ts`
- [ ] Run broader affected tests:
  - `rtk pnpm vitest run shared/utils/__tests__/keyword-group-match.test.ts server/utils/__tests__/project-pages.test.ts`
- [ ] Run typecheck with `rtk pnpm typecheck`.
- [ ] Review `rtk git diff --stat` and `rtk git diff --check`.
