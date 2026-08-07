# Tracked Keyword Groups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the empty `serp-tracking/keywords/groups/index.vue` stub into a real grouping feature for tracked SERP keywords: manual pin or rule-based auto-match, mirroring the existing GSC `keyword_groups` feature but scoped to `tracked_keywords`.

**Architecture:** Two new tables (`tracked_keyword_groups`, `tracked_keyword_group_rules`) mirror `keyword_groups`/`keyword_group_rules` exactly, plus a nullable `group_id` FK added to `tracked_keywords`. The generic rule matcher (`shared/utils/keyword-group-match.ts`) is reused as-is — it already only depends on `{ mode, term, normalizedTerm }` shapes, nothing GSC-specific. Auth/tenant-scoping (`resolveOwnedProject`) and rule-input validation (`keywordGroupBodySchema`, `normalizeKeywordGroupRules` from `server/utils/keyword-group-rule-input.ts`) are reused directly — both are already project-agnostic. Unlike the GSC groups endpoints (which join hypertable click/impression metrics — irrelevant here), the new endpoints compute `keywordCount`/`avgPosition` from the already-fetched `TrackedKeywordDto` list, no new hypertable queries.

**Tech Stack:** Nuxt 3/4, Vue 3 `<script setup>`, Drizzle ORM (Postgres), vitest, Zod.

**Spec:** `docs/superpowers/specs/2026-07-19-tracked-keyword-groups-design.md`
**Depends on:** `docs/superpowers/plans/2026-07-19-tracked-keywords-page.md` (must be implemented first — this plan extends `keywords/index.vue` and the `[id].patch.ts` endpoint it creates).

## Global Constraints

- Mirror `keyword_groups`/`keyword_group_rules` table shape exactly (see `server/db/schema.postgres.ts:820-859`), using `idColumns(tableName)` + `timestamps` from `server/db/helpers.ts`.
- Reuse `shared/utils/keyword-group-match.ts` unchanged — do not fork or duplicate matcher logic.
- Reuse `keywordGroupBodySchema` and `normalizeKeywordGroupRules` from `server/utils/keyword-group-rule-input.ts` unchanged for request validation — do not write a parallel validator.
- Reuse `resolveOwnedProject` from `server/utils/keyword-groups.ts` for auth/tenant scoping in the new endpoints.
- Manual `groupId` assignment always wins over rule matching (see Task 3).
- Migration must be hand-authored (per project convention — `db:generate` is broken/frozen) as `0025_tracked_keyword_groups.sql`, journal entry `idx: 25`, `tag: "0025_tracked_keyword_groups"`, `when` greater than `1783200000000` (use `1783800000000`), `breakpoints: true`, mirroring `0024_serp_rank_tracker.sql`'s exact style: `CREATE TABLE IF NOT EXISTS`, `--> statement-breakpoint` separators, idempotent `DO $$ ... EXCEPTION WHEN duplicate_object THEN null; END $$;` FK blocks, indexes last.
- Baseline: 8 pre-existing DB-connectivity test failures, 2 pre-existing typecheck errors. No NEW failures.
- `pnpm vitest run <file>`; full suite `pnpm test`; typecheck `pnpm typecheck`.

---

### Task 1: Schema + hand-authored migration

**Files:**

- Modify: `server/db/schema.postgres.ts` (add two new table exports after `trackedKeywords`, ~line 1238; add `groupId` column to `trackedKeywords`)
- Create: `server/db/migrations/postgres/0025_tracked_keyword_groups.sql`
- Modify: `server/db/migrations/postgres/meta/_journal.json` (append entry)
- Test: `server/db/__tests__/tracked-keyword-groups-schema.test.ts` (new)

**Interfaces:**

- Produces: Drizzle exports `trackedKeywordGroups`, `trackedKeywordGroupRules` (both with `.id`, `.cuid`, `.projectId`/`.groupId`, `.name`/`.mode`/`.term`/`.normalizedTerm`, `.createdAt`/`.updatedAt`); `trackedKeywords.groupId` (nullable integer FK). Consumed by Task 2's util and Task 3's endpoints.

- [ ] **Step 1: Write the failing test**

```ts
// server/db/__tests__/tracked-keyword-groups-schema.test.ts
import { describe, expect, it } from "vitest";
import {
  trackedKeywordGroups,
  trackedKeywordGroupRules,
  trackedKeywords,
} from "../schema.postgres";

describe("tracked keyword groups schema", () => {
  it("defines trackedKeywordGroups with id/cuid/projectId/name", () => {
    expect(trackedKeywordGroups.name).toBeDefined();
    expect(trackedKeywordGroups.projectId).toBeDefined();
    expect(trackedKeywordGroups.cuid).toBeDefined();
  });

  it("defines trackedKeywordGroupRules with groupId/mode/term/normalizedTerm", () => {
    expect(trackedKeywordGroupRules.groupId).toBeDefined();
    expect(trackedKeywordGroupRules.mode).toBeDefined();
    expect(trackedKeywordGroupRules.term).toBeDefined();
    expect(trackedKeywordGroupRules.normalizedTerm).toBeDefined();
  });

  it("adds a nullable groupId column to trackedKeywords", () => {
    expect(trackedKeywords.groupId).toBeDefined();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run server/db/__tests__/tracked-keyword-groups-schema.test.ts`
Expected: FAIL — `trackedKeywordGroups`/`trackedKeywordGroupRules` are not exported yet, `trackedKeywords.groupId` is undefined.

- [ ] **Step 3: Add the schema definitions**

In `server/db/schema.postgres.ts`, immediately after the closing `);` of `trackedKeywords` (end of the block at line 1238), insert:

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

Then, inside the existing `trackedKeywords` column definition (line 1207-1238), add a new column right after `targetPageUrl: text("target_page_url"),` (line 1224):

```ts
    groupId: integer("group_id").references(() => trackedKeywordGroups.id, {
      onDelete: "set null",
    }),
```

**Ordering constraint:** `trackedKeywordGroups` is referenced by `trackedKeywords.groupId`, but Drizzle table objects reference each other by JS variable, not textual position — since `trackedKeywordGroups` is declared as a new export placed _after_ `trackedKeywords` in this step, and `trackedKeywords.groupId` needs to reference it, either (a) declare `trackedKeywordGroups` and `trackedKeywordGroupRules` _before_ `trackedKeywords` instead (move the whole block earlier), or (b) since JS function/const hoisting doesn't apply to `export const` at module scope, verify TypeScript accepts the forward reference (it does within the same module scope for `pgTable` since these are all evaluated lazily via drizzle's builder pattern — check by running the typecheck in Step 5 before assuming; if it fails, move the two new table blocks to appear immediately _before_ `trackedKeywords` instead of after).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run server/db/__tests__/tracked-keyword-groups-schema.test.ts`
Expected: PASS (3/3).

- [ ] **Step 5: Typecheck**

Run: `pnpm typecheck`
Expected: only the 2 pre-existing errors. If a forward-reference error appears, apply the reordering fallback from Step 3's ordering note.

- [ ] **Step 6: Hand-author the migration SQL**

Read `server/db/migrations/postgres/0024_serp_rank_tracker.sql` in full first to copy its exact formatting conventions (quoting, `--> statement-breakpoint` placement, `DO $$` FK block style). Then create:

```sql
CREATE TABLE IF NOT EXISTS "tracked_keyword_groups" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "tracked_keyword_groups_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tracked_keyword_group_rules" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"group_id" integer NOT NULL,
	"mode" text NOT NULL,
	"term" text NOT NULL,
	"normalized_term" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "tracked_keyword_group_rules_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
ALTER TABLE "tracked_keywords" ADD COLUMN IF NOT EXISTS "group_id" integer;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tracked_keyword_groups" ADD CONSTRAINT "tracked_keyword_groups_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tracked_keyword_group_rules" ADD CONSTRAINT "tracked_keyword_group_rules_group_id_tracked_keyword_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."tracked_keyword_groups"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tracked_keywords" ADD CONSTRAINT "tracked_keywords_group_id_tracked_keyword_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."tracked_keyword_groups"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tracked_keyword_groups_project_name_unique" ON "tracked_keyword_groups" USING btree ("project_id","name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tracked_keyword_groups_project_idx" ON "tracked_keyword_groups" USING btree ("project_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tracked_keyword_group_rules_group_mode_term_unique" ON "tracked_keyword_group_rules" USING btree ("group_id","mode","normalized_term");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tracked_keyword_group_rules_group_idx" ON "tracked_keyword_group_rules" USING btree ("group_id");
```

Verify against `0024_serp_rank_tracker.sql`'s FK-naming convention (`<table>_<column>_<ref_table>_<ref_column>_fk`) before finalizing — match it exactly if it differs from the guess above.

- [ ] **Step 7: Append the journal entry**

In `server/db/migrations/postgres/meta/_journal.json`, add a new object to the `entries` array immediately after the `idx: 24` entry:

```json
{
  "idx": 25,
  "version": "7",
  "when": 1783800000000,
  "tag": "0025_tracked_keyword_groups",
  "breakpoints": true
}
```

- [ ] **Step 8: Apply the migration against the dev/test DB and verify**

Run whatever this project's migration-apply command is (check `package.json` scripts for `db:migrate` or similar — do NOT run `db:generate`, it's broken per project convention). Confirm no errors. If there's no reachable DB in this environment, note that in the report and rely on Step 4's schema-level test plus a dry read of the SQL for correctness (idempotent `IF NOT EXISTS`/`DO $$` blocks mean re-running is always safe).

- [ ] **Step 9: Commit**

```bash
git add server/db/schema.postgres.ts server/db/migrations/postgres/0025_tracked_keyword_groups.sql server/db/migrations/postgres/meta/_journal.json server/db/__tests__/tracked-keyword-groups-schema.test.ts
git commit -m "feat(serp): add tracked_keyword_groups schema and migration"
```

---

### Task 2: Server util — matching, listing, resolving

**Files:**

- Create: `server/utils/tracked-keyword-groups.ts`
- Test: `server/utils/__tests__/tracked-keyword-groups.test.ts`

**Interfaces:**

- Consumes: `trackedKeywordGroups`, `trackedKeywordGroupRules`, `trackedKeywords` (Task 1); `toKeywordGroupRuleNodes`, `queryMatchesRuleNodes` from `shared/utils/keyword-group-match.ts`; `listTrackedKeywordDtos` from `server/utils/serp-keywords.ts`.
- Produces:
  - `type TrackedKeywordGroupWithRules = { id: number; cuid: string; name: string; createdAt: Date; rules: { mode: string; term: string; normalizedTerm: string }[] }`
  - `loadTrackedKeywordGroupsWithRules(projectId: number): Promise<TrackedKeywordGroupWithRules[]>`
  - `resolveTrackedKeywordGroup(normalizedKeyword: string, manualGroupId: number | null, groups: TrackedKeywordGroupWithRules[]): TrackedKeywordGroupWithRules | null`
  - `listTrackedKeywordGroupDtos(projectId: number, domain: string): Promise<{ id: string; name: string; keywordCount: number; avgPosition: number | null }[]>`

Consumed by Task 3's endpoints.

- [ ] **Step 1: Write the failing test**

```ts
// server/utils/__tests__/tracked-keyword-groups.test.ts
import { describe, expect, it } from "vitest";
import { resolveTrackedKeywordGroup } from "../tracked-keyword-groups";

const brandGroup = {
  id: 1,
  cuid: "grp_brand",
  name: "Brand",
  createdAt: new Date("2026-01-01"),
  rules: [{ mode: "contains", term: "acme", normalizedTerm: "acme" }],
};

const genericGroup = {
  id: 2,
  cuid: "grp_generic",
  name: "Generic",
  createdAt: new Date("2026-01-02"),
  rules: [{ mode: "contains", term: "seo", normalizedTerm: "seo" }],
};

describe("resolveTrackedKeywordGroup", () => {
  it("prefers a manual group assignment over rule matching", () => {
    const result = resolveTrackedKeywordGroup(
      "acme seo tool",
      genericGroup.id,
      [brandGroup, genericGroup],
    );
    expect(result?.id).toBe(genericGroup.id);
  });

  it("falls back to rule matching when no manual group is set", () => {
    const result = resolveTrackedKeywordGroup("acme rank tracker", null, [
      brandGroup,
      genericGroup,
    ]);
    expect(result?.id).toBe(brandGroup.id);
  });

  it("returns null when nothing matches and no manual group is set", () => {
    const result = resolveTrackedKeywordGroup("unrelated phrase", null, [
      brandGroup,
      genericGroup,
    ]);
    expect(result).toBeNull();
  });

  it("returns the first matching group in creation order when multiple rules match", () => {
    const overlapping = {
      id: 3,
      cuid: "grp_overlap",
      name: "Overlap",
      createdAt: new Date("2025-12-01"),
      rules: [{ mode: "contains", term: "seo", normalizedTerm: "seo" }],
    };
    const result = resolveTrackedKeywordGroup("seo tool", null, [
      overlapping,
      genericGroup,
    ]);
    expect(result?.id).toBe(overlapping.id);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run server/utils/__tests__/tracked-keyword-groups.test.ts`
Expected: FAIL — `ENOENT` (module doesn't exist).

- [ ] **Step 3: Implement the util**

```ts
// server/utils/tracked-keyword-groups.ts
import { eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import {
  trackedKeywordGroupRules,
  trackedKeywordGroups,
  trackedKeywords,
} from "#server/db/schema.postgres";
import {
  queryMatchesRuleNodes,
  toKeywordGroupRuleNodes,
} from "~~/shared/utils/keyword-group-match";
import { listTrackedKeywordDtos } from "./serp-keywords";

export type TrackedKeywordGroupRuleRow = {
  mode: string;
  term: string;
  normalizedTerm: string;
};

export type TrackedKeywordGroupWithRules = {
  id: number;
  cuid: string;
  name: string;
  createdAt: Date;
  rules: TrackedKeywordGroupRuleRow[];
};

export async function loadTrackedKeywordGroupsWithRules(
  projectId: number,
): Promise<TrackedKeywordGroupWithRules[]> {
  const groups = await db
    .select({
      id: trackedKeywordGroups.id,
      cuid: trackedKeywordGroups.cuid,
      name: trackedKeywordGroups.name,
      createdAt: trackedKeywordGroups.createdAt,
    })
    .from(trackedKeywordGroups)
    .where(eq(trackedKeywordGroups.projectId, projectId))
    .orderBy(trackedKeywordGroups.createdAt);

  if (groups.length === 0) return [];

  const groupIds = groups.map((g) => g.id);
  const allRules = await db
    .select({
      groupId: trackedKeywordGroupRules.groupId,
      mode: trackedKeywordGroupRules.mode,
      term: trackedKeywordGroupRules.term,
      normalizedTerm: trackedKeywordGroupRules.normalizedTerm,
    })
    .from(trackedKeywordGroupRules)
    .where(inArray(trackedKeywordGroupRules.groupId, groupIds));

  const rulesByGroup = new Map<number, TrackedKeywordGroupRuleRow[]>();
  for (const row of allRules) {
    const list = rulesByGroup.get(row.groupId) ?? [];
    list.push({
      mode: row.mode,
      term: row.term,
      normalizedTerm: row.normalizedTerm,
    });
    rulesByGroup.set(row.groupId, list);
  }

  return groups.map((g) => ({ ...g, rules: rulesByGroup.get(g.id) ?? [] }));
}

export function resolveTrackedKeywordGroup(
  normalizedKeyword: string,
  manualGroupId: number | null,
  groups: readonly TrackedKeywordGroupWithRules[],
): TrackedKeywordGroupWithRules | null {
  if (manualGroupId !== null) {
    return groups.find((g) => g.id === manualGroupId) ?? null;
  }

  for (const group of groups) {
    const nodes = toKeywordGroupRuleNodes(group.rules);
    if (queryMatchesRuleNodes(normalizedKeyword, nodes)) return group;
  }

  return null;
}

export async function listTrackedKeywordGroupDtos(
  projectId: number,
  domain: string,
): Promise<
  {
    id: string;
    name: string;
    keywordCount: number;
    avgPosition: number | null;
  }[]
> {
  const [groups, trackedRows] = await Promise.all([
    loadTrackedKeywordGroupsWithRules(projectId),
    db
      .select({
        cuid: trackedKeywords.cuid,
        normalizedKeyword: trackedKeywords.normalizedKeyword,
        groupId: trackedKeywords.groupId,
      })
      .from(trackedKeywords)
      .where(eq(trackedKeywords.projectId, projectId)),
  ]);

  if (groups.length === 0) return [];

  const dtos = await listTrackedKeywordDtos(projectId, domain);
  const positionByCuid = new Map(dtos.map((d) => [d.id, d.position]));

  return groups.map((group) => {
    const members = trackedRows.filter(
      (row) =>
        resolveTrackedKeywordGroup(row.normalizedKeyword, row.groupId, groups)
          ?.id === group.id,
    );
    const positions = members
      .map((m) => positionByCuid.get(m.cuid))
      .filter((p): p is number => typeof p === "number");
    const avgPosition =
      positions.length > 0
        ? Math.round(
            (positions.reduce((sum, p) => sum + p, 0) / positions.length) * 10,
          ) / 10
        : null;
    return {
      id: group.cuid,
      name: group.name,
      keywordCount: members.length,
      avgPosition,
    };
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run server/utils/__tests__/tracked-keyword-groups.test.ts`
Expected: PASS (4/4).

- [ ] **Step 5: Typecheck + commit**

Run: `pnpm typecheck` — only the 2 pre-existing errors.

```bash
git add server/utils/tracked-keyword-groups.ts server/utils/__tests__/tracked-keyword-groups.test.ts
git commit -m "feat(serp): add tracked-keyword-group resolution and listing utilities"
```

---

### Task 3: CRUD endpoints + extend keywords PATCH for manual group assignment

**Files:**

- Create: `server/api/projects/[cuid]/tracked-keyword-groups/index.get.ts`
- Create: `server/api/projects/[cuid]/tracked-keyword-groups/index.post.ts`
- Create: `server/api/projects/[cuid]/tracked-keyword-groups/[groupId].get.ts`
- Create: `server/api/projects/[cuid]/tracked-keyword-groups/[groupId].patch.ts`
- Create: `server/api/projects/[cuid]/tracked-keyword-groups/[groupId].delete.ts`
- Modify: `server/api/projects/[cuid]/tracked-keywords/[id].patch.ts` (from the keywords-page plan, Task 1 — add `groupId` handling)
- Modify: `server/utils/serp-keywords.ts` (extend `updateTrackedKeyword`'s patch type)
- Test: `server/api/projects/__tests__/tracked-keyword-groups-crud.test.ts`

**Interfaces:**

- Consumes: `resolveOwnedProject` (`server/utils/keyword-groups.ts`), `keywordGroupBodySchema`/`normalizeKeywordGroupRules` (`server/utils/keyword-group-rule-input.ts`), `loadTrackedKeywordGroupsWithRules`/`listTrackedKeywordGroupDtos`/`resolveTrackedKeywordGroup` (Task 2), `updateTrackedKeyword` (keywords-page plan Task 1).
- Produces: the 5 REST endpoints below. Consumed by Task 5/6's frontend.

- [ ] **Step 1: Write the failing test**

```ts
// server/api/projects/__tests__/tracked-keyword-groups-crud.test.ts
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

function read(rel: string) {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
}

describe("tracked-keyword-groups endpoints", () => {
  it("GET / lists groups scoped to the owned project", () => {
    const src = read("../[cuid]/tracked-keyword-groups/index.get.ts");
    expect(src).toContain("resolveOwnedProject");
    expect(src).toContain("listTrackedKeywordGroupDtos");
  });

  it("POST / validates the body with keywordGroupBodySchema", () => {
    const src = read("../[cuid]/tracked-keyword-groups/index.post.ts");
    expect(src).toContain("keywordGroupBodySchema");
    expect(src).toContain("normalizeKeywordGroupRules");
  });

  it("GET /[groupId] returns group detail with matched keywords", () => {
    const src = read("../[cuid]/tracked-keyword-groups/[groupId].get.ts");
    expect(src).toContain("resolveTrackedKeywordGroup");
  });

  it("PATCH /[groupId] replaces name/rules", () => {
    const src = read("../[cuid]/tracked-keyword-groups/[groupId].patch.ts");
    expect(src).toContain("keywordGroupBodySchema");
  });

  it("DELETE /[groupId] removes the group", () => {
    const src = read("../[cuid]/tracked-keyword-groups/[groupId].delete.ts");
    expect(src).toContain("delete(");
  });

  it("tracked-keywords PATCH endpoint accepts groupId", () => {
    const src = read("../[cuid]/tracked-keywords/[id].patch.ts");
    expect(src).toContain("groupId");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run server/api/projects/__tests__/tracked-keyword-groups-crud.test.ts`
Expected: FAIL — `ENOENT` on the 5 new files; `groupId` not yet in `[id].patch.ts`.

- [ ] **Step 3: Extend `updateTrackedKeyword` for `groupId`**

In `server/utils/serp-keywords.ts`, widen the `patch` parameter type of `updateTrackedKeyword` (added by the keywords-page plan) to include `groupId?: string | null`, and inside the function body add, alongside the existing `targetPageId` branch:

```ts
if (patch.groupId !== undefined) {
  if (patch.groupId === null) {
    update.groupId = null;
  } else {
    const [group] = await db
      .select({ id: trackedKeywordGroups.id })
      .from(trackedKeywordGroups)
      .where(
        and(
          eq(trackedKeywordGroups.cuid, patch.groupId),
          eq(trackedKeywordGroups.projectId, projectId),
        ),
      )
      .limit(1);
    if (!group) return { ok: false, reason: "target_page_not_found" };
    update.groupId = group.id;
  }
}
```

Add `groupId: number | null` to the local `update` object's type, and import `trackedKeywordGroups` at the top of `server/utils/serp-keywords.ts`.

Then in `server/api/projects/[cuid]/tracked-keywords/[id].patch.ts`, add `groupId: body?.groupId` to the `updateTrackedKeyword(...)` call's options object, alongside `active` and `targetPageId`.

- [ ] **Step 4: Implement `GET /tracked-keyword-groups`**

```ts
// server/api/projects/[cuid]/tracked-keyword-groups/index.get.ts
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import { listTrackedKeywordGroupDtos } from "#server/utils/tracked-keyword-groups";
import { projectDomain } from "#server/utils/serp-keywords";
import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import { eq } from "drizzle-orm";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);
  const [row] = await db
    .select({ rootUrl: projects.rootUrl })
    .from(projects)
    .where(eq(projects.id, project.id))
    .limit(1);
  const groups = await listTrackedKeywordGroupDtos(
    project.id,
    projectDomain(row?.rootUrl ?? ""),
  );
  return { groups };
});
```

- [ ] **Step 5: Implement `POST /tracked-keyword-groups`**

```ts
// server/api/projects/[cuid]/tracked-keyword-groups/index.post.ts
import { db } from "#server/db";
import {
  trackedKeywordGroupRules,
  trackedKeywordGroups,
} from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import {
  keywordGroupBodySchema,
  normalizeKeywordGroupRules,
} from "#server/utils/keyword-group-rule-input";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);

  const body = await readValidatedBody(event, keywordGroupBodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  const rules = normalizeKeywordGroupRules(body.data.rules);
  if (rules.length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: "At least one valid rule is required",
    });
  }

  let inserted: { id: number; cuid: string; name: string } | undefined;
  try {
    const rows = await db
      .insert(trackedKeywordGroups)
      .values({ projectId: project.id, name: body.data.name })
      .returning({
        id: trackedKeywordGroups.id,
        cuid: trackedKeywordGroups.cuid,
        name: trackedKeywordGroups.name,
      });
    inserted = rows[0];
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === "23505")
      throw createError({
        statusCode: 409,
        statusMessage: "Gruppenname bereits vergeben",
      });
    throw error;
  }
  if (!inserted) throw createError({ statusCode: 500 });

  await db
    .insert(trackedKeywordGroupRules)
    .values(
      rules.map((rule) => ({
        groupId: inserted!.id,
        mode: rule.mode,
        term: rule.term,
        normalizedTerm: rule.normalizedTerm,
      })),
    )
    .onConflictDoNothing();

  return { id: inserted.cuid, name: inserted.name };
});
```

- [ ] **Step 6: Implement `GET /tracked-keyword-groups/[groupId]`**

```ts
// server/api/projects/[cuid]/tracked-keyword-groups/[groupId].get.ts
import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  trackedKeywordGroups,
  trackedKeywords,
} from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import {
  listTrackedKeywordDtos,
  projectDomain,
} from "#server/utils/serp-keywords";
import {
  loadTrackedKeywordGroupsWithRules,
  resolveTrackedKeywordGroup,
} from "#server/utils/tracked-keyword-groups";
import { projects } from "#server/db/schema.postgres";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);
  const groupId = getRouterParam(event, "groupId") as string;

  const [group] = await db
    .select({
      id: trackedKeywordGroups.id,
      cuid: trackedKeywordGroups.cuid,
      name: trackedKeywordGroups.name,
    })
    .from(trackedKeywordGroups)
    .where(
      and(
        eq(trackedKeywordGroups.cuid, groupId),
        eq(trackedKeywordGroups.projectId, project.id),
      ),
    )
    .limit(1);
  if (!group) throw createError({ statusCode: 404 });

  const [row] = await db
    .select({ rootUrl: projects.rootUrl })
    .from(projects)
    .where(eq(projects.id, project.id))
    .limit(1);
  const [groups, dtos, trackedRows] = await Promise.all([
    loadTrackedKeywordGroupsWithRules(project.id),
    listTrackedKeywordDtos(project.id, projectDomain(row?.rootUrl ?? "")),
    db
      .select({
        cuid: trackedKeywords.cuid,
        normalizedKeyword: trackedKeywords.normalizedKeyword,
        groupId: trackedKeywords.groupId,
      })
      .from(trackedKeywords)
      .where(eq(trackedKeywords.projectId, project.id)),
  ]);

  const memberCuids = new Set(
    trackedRows
      .filter(
        (r) =>
          resolveTrackedKeywordGroup(r.normalizedKeyword, r.groupId, groups)
            ?.id === group.id,
      )
      .map((r) => r.cuid),
  );

  return {
    id: group.cuid,
    name: group.name,
    keywords: dtos.filter((d) => memberCuids.has(d.id)),
  };
});
```

- [ ] **Step 7: Implement `PATCH /tracked-keyword-groups/[groupId]`**

```ts
// server/api/projects/[cuid]/tracked-keyword-groups/[groupId].patch.ts
import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  trackedKeywordGroupRules,
  trackedKeywordGroups,
} from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import {
  keywordGroupBodySchema,
  normalizeKeywordGroupRules,
} from "#server/utils/keyword-group-rule-input";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);
  const groupId = getRouterParam(event, "groupId") as string;

  const [group] = await db
    .select({ id: trackedKeywordGroups.id })
    .from(trackedKeywordGroups)
    .where(
      and(
        eq(trackedKeywordGroups.cuid, groupId),
        eq(trackedKeywordGroups.projectId, project.id),
      ),
    )
    .limit(1);
  if (!group) throw createError({ statusCode: 404 });

  const body = await readValidatedBody(event, keywordGroupBodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }
  const rules = normalizeKeywordGroupRules(body.data.rules);
  if (rules.length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: "At least one valid rule is required",
    });
  }

  await db
    .update(trackedKeywordGroups)
    .set({ name: body.data.name })
    .where(eq(trackedKeywordGroups.id, group.id));
  await db
    .delete(trackedKeywordGroupRules)
    .where(eq(trackedKeywordGroupRules.groupId, group.id));
  await db
    .insert(trackedKeywordGroupRules)
    .values(
      rules.map((rule) => ({
        groupId: group.id,
        mode: rule.mode,
        term: rule.term,
        normalizedTerm: rule.normalizedTerm,
      })),
    )
    .onConflictDoNothing();

  return { ok: true };
});
```

- [ ] **Step 8: Implement `DELETE /tracked-keyword-groups/[groupId]`**

```ts
// server/api/projects/[cuid]/tracked-keyword-groups/[groupId].delete.ts
import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { trackedKeywordGroups } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);
  const groupId = getRouterParam(event, "groupId") as string;

  const [group] = await db
    .select({ id: trackedKeywordGroups.id })
    .from(trackedKeywordGroups)
    .where(
      and(
        eq(trackedKeywordGroups.cuid, groupId),
        eq(trackedKeywordGroups.projectId, project.id),
      ),
    )
    .limit(1);
  if (!group) throw createError({ statusCode: 404 });

  await db
    .delete(trackedKeywordGroups)
    .where(eq(trackedKeywordGroups.id, group.id));
  return { ok: true };
});
```

(`tracked_keyword_group_rules` rows cascade-delete via the FK's `onDelete: "cascade"`; `tracked_keywords.groupId` referencing this group is set to `null` via `onDelete: "set null"` — both from Task 1's schema, no manual cleanup needed here.)

- [ ] **Step 9: Run test to verify it passes**

Run: `pnpm vitest run server/api/projects/__tests__/tracked-keyword-groups-crud.test.ts`
Expected: PASS (6/6).

- [ ] **Step 10: Typecheck + commit**

Run: `pnpm typecheck` — only the 2 pre-existing errors. Resolve any import-path or duplicate-import issues (e.g. `projects` imported twice in `[groupId].get.ts` — consolidate into one import statement).

```bash
git add server/api/projects/\[cuid\]/tracked-keyword-groups server/api/projects/\[cuid\]/tracked-keywords/\[id\].patch.ts server/utils/serp-keywords.ts server/api/projects/__tests__/tracked-keyword-groups-crud.test.ts
git commit -m "feat(serp): add tracked-keyword-group CRUD endpoints and manual group assignment"
```

---

### Task 4: `TrackedKeywordGroupForm.vue` + `keywords/groups/index.vue` (card grid)

**Files:**

- Create: `app/components/app/TrackedKeywordGroupForm.vue`
- Modify: `app/pages/project/[project]/serp-tracking/keywords/groups/index.vue` (full rewrite)
- Test: `app/pages/project-serp-keyword-groups-index.test.ts` (new)

**Interfaces:**

- Consumes: `KeywordGroupRuleBuilderNode.vue` + its types file (`app/components/app/KeywordGroupRuleBuilderNode.types.ts`) — reused directly, same rule modes/tree shape as `KeywordGroupForm.vue` already uses. `GET /tracked-keyword-groups`, `POST /tracked-keyword-groups` (Task 3).
- Produces: nothing consumed by later tasks (Task 6 is independent of this file).

- [ ] **Step 1: Write the failing test**

```ts
// app/pages/project-serp-keyword-groups-index.test.ts
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL(
      "./project/[project]/serp-tracking/keywords/groups/index.vue",
      import.meta.url,
    ),
  ),
  "utf8",
);

describe("tracked keyword groups index page", () => {
  it("is an auth-guarded app-layout page", () => {
    expect(source).toContain('middleware: "auth"');
    expect(source).toContain('layout: "app"');
  });

  it("fetches the groups list", () => {
    expect(source).toContain("/tracked-keyword-groups");
  });

  it("renders a card grid, not a table", () => {
    expect(source).toContain("grid");
    expect(source).not.toContain("<table");
  });

  it("opens TrackedKeywordGroupForm to create a group", () => {
    expect(source).toContain("TrackedKeywordGroupForm");
  });

  it("links each card to the group detail route", () => {
    expect(source).toContain("keywords/groups/");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run app/pages/project-serp-keyword-groups-index.test.ts`
Expected: FAIL — current stub is a static placeholder with none of this.

- [ ] **Step 3: Read the reference form component first**

Read `app/components/app/KeywordGroupForm.vue` and `app/components/app/KeywordGroupRuleBuilderNode.vue` + `.types.ts` in full before writing `TrackedKeywordGroupForm.vue` — copy the same draft-tree state shape (`DraftKeywordGroupRuleNode` etc.) and the same `treeActions` (`addRule`/`addGroup`/`removeNode`/`setGroupOperator`/`toggleGroupNot`/`setRuleMode`/`setRuleTerm`/`toggleRuleNot`) so `KeywordGroupRuleBuilderNode.vue` can be reused unmodified. The only differences from `KeywordGroupForm.vue`: (a) submit posts to `/api/projects/[cuid]/tracked-keyword-groups` instead of `/groups`, (b) drop the live GSC-query match-count preview (`filterQueriesByRuleNodes` needs a `normalizedQuery` candidate list this feature doesn't fetch — omit that preview entirely, out of scope per the spec's non-goals).

- [ ] **Step 4: Implement `TrackedKeywordGroupForm.vue`**

Structure: name input + `KeywordGroupRuleBuilderNode` tree editor (reused component, same props/emit contract as in `KeywordGroupForm.vue`) + submit button emitting `submit: { name: string; rules: KeywordGroupRuleInput[] }` (reuse the `KeywordGroupRuleInput` type from `shared/types/keyword-groups.ts` — it's already project-agnostic). Do not add the query-count preview.

- [ ] **Step 5: Implement `keywords/groups/index.vue`**

```vue
<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app", title: "Keyword-Gruppen" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

type TrackedKeywordGroupDto = {
  id: string;
  name: string;
  keywordCount: number;
  avgPosition: number | null;
};

const { data, refresh } = await useAsyncData(
  `tracked-keyword-groups:${projectId}`,
  () =>
    $fetch<{ groups: TrackedKeywordGroupDto[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups`,
    ),
  { default: () => ({ groups: [] }) },
);

const showForm = ref(false);

async function onSubmit(payload: { name: string; rules: unknown[] }) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups`,
    {
      method: "POST",
      body: payload,
    },
  );
  showForm.value = false;
  await refresh();
}

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Keyword-Gruppen" },
]);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Keyword-Gruppen" :crumbs="crumbs">
      <template #actions>
        <Button @click="showForm = true">+ Neue Gruppe</Button>
      </template>
    </AppPrototypePageHeader>
    <section class="prototype-content space-y-4">
      <TrackedKeywordGroupForm
        v-if="showForm"
        @submit="onSubmit"
        @cancel="showForm = false"
      />

      <div
        v-if="data.groups.length > 0"
        class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
      >
        <NuxtLink
          v-for="group in data.groups"
          :key="group.id"
          :to="
            localePath(
              `/project/${projectId}/serp-tracking/keywords/groups/${group.id}`,
            )
          "
          class="prototype-card block p-4 hover:border-primary"
        >
          <h3 class="text-sm font-semibold">{{ group.name }}</h3>
          <p class="mt-2 text-xs text-muted-foreground">
            {{ group.keywordCount }} Keyword(s)
          </p>
          <p class="text-xs text-muted-foreground">
            Ø Position:
            {{ group.avgPosition === null ? "—" : group.avgPosition }}
          </p>
        </NuxtLink>
      </div>
      <div v-else class="prototype-card">
        <p class="px-4 py-6 text-sm text-muted-foreground">
          Noch keine Gruppen. Erstelle oben eine neue Gruppe.
        </p>
      </div>
    </section>
  </div>
</template>
```

- [ ] **Step 6: Run test to verify it passes**

Run: `pnpm vitest run app/pages/project-serp-keyword-groups-index.test.ts`
Expected: PASS (5/5).

- [ ] **Step 7: Typecheck + commit**

Run: `pnpm typecheck` — only the 2 pre-existing errors.

```bash
git add app/components/app/TrackedKeywordGroupForm.vue app/pages/project/\[project\]/serp-tracking/keywords/groups/index.vue app/pages/project-serp-keyword-groups-index.test.ts
git commit -m "feat(serp): add tracked-keyword group creation form and card-grid index page"
```

---

### Task 5: `keywords/groups/[groupId].vue` detail page

**Files:**

- Create: `app/pages/project/[project]/serp-tracking/keywords/groups/[groupId].vue`
- Test: `app/pages/project-serp-keyword-group-detail.test.ts` (new)

**Interfaces:**

- Consumes: `GET /tracked-keyword-groups/[groupId]` (Task 3), `PATCH /tracked-keywords/[id]` with `groupId: null` (Task 3's extension), `AppRankDeltaCell`, `AppSearchVolumeCell`.
- Produces: nothing consumed elsewhere.

- [ ] **Step 1: Write the failing test**

```ts
// app/pages/project-serp-keyword-group-detail.test.ts
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL(
      "./project/[project]/serp-tracking/keywords/groups/[groupId].vue",
      import.meta.url,
    ),
  ),
  "utf8",
);

describe("tracked keyword group detail page", () => {
  it("is an auth-guarded app-layout page", () => {
    expect(source).toContain('middleware: "auth"');
    expect(source).toContain('layout: "app"');
  });

  it("fetches the group detail by route param", () => {
    expect(source).toContain("route.params.groupId");
    expect(source).toContain("/tracked-keyword-groups/");
  });

  it("offers un-pinning a manually assigned keyword", () => {
    expect(source).toContain("groupId: null");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run app/pages/project-serp-keyword-group-detail.test.ts`
Expected: FAIL — `ENOENT`.

- [ ] **Step 3: Implement the page**

```vue
<script setup lang="ts">
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";

definePageMeta({ middleware: "auth", layout: "app", title: "Keyword-Gruppe" });

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const groupId = route.params.groupId as string;

const { data, refresh } = await useAsyncData(
  `tracked-keyword-group:${projectId}:${groupId}`,
  () =>
    $fetch<{ id: string; name: string; keywords: TrackedKeywordDto[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups/${encodeURIComponent(groupId)}`,
    ),
);

async function removeFromGroup(keyword: TrackedKeywordDto) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${encodeURIComponent(keyword.id)}`,
    { method: "PATCH", body: { groupId: null } },
  );
  await refresh();
}

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  {
    label: "Keyword-Gruppen",
    to: localePath(`/project/${projectId}/serp-tracking/keywords/groups`),
  },
  { label: data.value?.name ?? "" },
]);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader :title="data?.name ?? ''" :crumbs="crumbs" />
    <section class="prototype-content">
      <div class="prototype-card overflow-hidden">
        <ul class="divide-y divide-border">
          <li
            v-for="k in data?.keywords ?? []"
            :key="k.id"
            class="flex items-center justify-between px-4 py-2.5 text-sm"
          >
            <span class="font-medium">{{ k.keyword }}</span>
            <span class="flex items-center gap-3 text-xs text-muted-foreground">
              <AppRankDeltaCell :change="k.change" />
              <Button variant="outline" size="sm" @click="removeFromGroup(k)">
                Aus Gruppe entfernen
              </Button>
            </span>
          </li>
        </ul>
        <p
          v-if="(data?.keywords.length ?? 0) === 0"
          class="px-4 py-6 text-sm text-muted-foreground"
        >
          Keine Keywords in dieser Gruppe.
        </p>
      </div>
    </section>
  </div>
</template>
```

Note: the "Aus Gruppe entfernen" action un-pins any keyword (sets `groupId: null`), regardless of whether it was manually pinned or rule-matched — per the spec, a rule-matched keyword with no manual pin will simply re-match the same group on next load, making this action a no-op UX-wise for that case. This is acceptable (matches spec §"Aus Gruppe entfernen" description); do not add extra logic to detect/disable the button for rule-matched-only members — that was flagged as a nice-to-have in the spec, not a requirement, and the DTO returned by `GET /tracked-keyword-groups/[groupId]` doesn't currently distinguish manual-vs-rule membership (would require extending the response — out of scope, YAGNI for this first pass).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run app/pages/project-serp-keyword-group-detail.test.ts`
Expected: PASS (3/3).

- [ ] **Step 5: Typecheck + commit**

Run: `pnpm typecheck` — only the 2 pre-existing errors.

```bash
git add app/pages/project/\[project\]/serp-tracking/keywords/groups/\[groupId\].vue app/pages/project-serp-keyword-group-detail.test.ts
git commit -m "feat(serp): add tracked-keyword group detail page"
```

---

### Task 6: Add "Gruppe" column to `keywords/index.vue`

**Files:**

- Modify: `app/pages/project/[project]/serp-tracking/keywords/index.vue` (from the keywords-page plan)
- Test: `app/pages/project-serp-keywords-management.test.ts` (extend the existing test from the keywords-page plan)

**Interfaces:**

- Consumes: `GET /tracked-keyword-groups` (Task 3, for the dropdown options), `PATCH /tracked-keywords/[id]` with `groupId` (Task 3's extension).

- [ ] **Step 1: Extend the existing test**

Add to `app/pages/project-serp-keywords-management.test.ts` (created by the keywords-page plan):

```ts
it("fetches available groups and offers a group-assignment column", () => {
  expect(source).toContain("/tracked-keyword-groups");
  expect(source).toContain("columns.group");
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run app/pages/project-serp-keywords-management.test.ts`
Expected: FAIL — the new assertion fails against the current file (no group fetch/column yet).

- [ ] **Step 3: Add the i18n key**

In `i18n/locales/de.ts`, inside `serp.keywordsPage.columns` (added by the keywords-page plan's Task 3), add `group: "Gruppe",`. Do the same (`group: "Group",`) in `i18n/locales/en.ts`.

- [ ] **Step 4: Extend the page**

In `keywords/index.vue`'s `<script setup>`, add a groups fetch:

```ts
const { data: groupsData, refresh: refreshGroups } = await useAsyncData(
  `tracked-keyword-groups-options:${projectId}`,
  () =>
    $fetch<{ groups: { id: string; name: string }[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/tracked-keyword-groups`,
      fetchOptions,
    ),
  { default: () => ({ groups: [] }) },
);

async function setGroup(keyword: TrackedKeywordDto, groupId: string | null) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/tracked-keywords/${encodeURIComponent(keyword.id)}`,
    { method: "PATCH", body: { groupId } },
  );
  await refresh();
}
```

In the table `<thead>`, add a new `<th>` after "Ziel-Seite": `<th class="px-4 py-2">{{ $t("serp.keywordsPage.columns.group") }}</th>`.

In the table body row (inside the `v-for="k in activeKeywords"` `<tr>`), add a matching `<td>` after the target-page `<td>`:

```html
<td class="px-4 py-2">
  <select
    class="h-7 rounded-sm border border-border bg-secondary px-2 text-xs"
    @change="setGroup(k, ($event.target as HTMLSelectElement).value || null)"
  >
    <option value="">—</option>
    <option v-for="g in groupsData.groups" :key="g.id" :value="g.id">
      {{ g.name }}
    </option>
  </select>
</td>
```

Note: this dropdown doesn't preselect the keyword's current group because `TrackedKeywordDto` (returned by `GET /tracked-keywords`, consumed here) doesn't currently expose a `groupId`/group name field — only the resolution endpoints in Task 2/3 compute membership. Preselecting correctly would require extending `TrackedKeywordDto` to include the resolved group id, which the spec's "Gruppe" column note flags as a nice-to-have visual distinction (manual vs rule-matched badge) but doesn't strictly require for the dropdown to function as an assignment control. Leave as a plain unselected dropdown for this pass — do not extend `TrackedKeywordDto`'s shape, that's a larger cross-cutting change outside this task's scope.

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm vitest run app/pages/project-serp-keywords-management.test.ts`
Expected: PASS (all assertions, including the new one).

- [ ] **Step 6: Typecheck + full suite**

Run: `pnpm typecheck` — only the 2 pre-existing errors.
Run: `pnpm test` — no new failures vs the 8 pre-existing DB-connectivity baseline.

- [ ] **Step 7: Commit**

```bash
git add app/pages/project/\[project\]/serp-tracking/keywords/index.vue app/pages/project-serp-keywords-management.test.ts i18n/locales/de.ts i18n/locales/en.ts
git commit -m "feat(serp): add group-assignment column to the keywords management table"
```
