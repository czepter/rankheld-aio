# Competitor Tracking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the empty `serp-tracking/competitors/index.vue` stub into a real feature: explicit competitor-domain tracking with rank derived from already-collected SERP snapshots (no new scraping), plus auto-suggested competitor domains with a persistent per-project decline list and a static cross-project aggregator blocklist.

**Architecture:** Two new plain relational tables (`tracked_competitors`, `tracked_competitor_declines`), mirroring the `idColumns`/`timestamps` convention. Rank derivation reads the existing `serp_rankings.items` jsonb (already populated by the SERP measurement pipeline) and searches for the competitor's normalized domain — no worker/scraper changes needed. A static code-only blocklist (`shared/utils/aggregator-domain-blocklist.ts`) filters out social/aggregator noise from suggestions.

**Tech Stack:** Nuxt 3/4, Vue 3 `<script setup>`, Drizzle ORM (Postgres), vitest.

**Spec:** `docs/superpowers/specs/2026-07-19-competitors-design.md`
**Independent of:** the tracked-keywords-page and tracked-keyword-groups plans — this one only reads `trackedKeywords`/`serpRankings`, doesn't modify either.

## Global Constraints

- New tables use `idColumns(tableName)` + `timestamps` from `server/db/helpers.ts`, same convention as `trackedKeywords`/`keywordGroups`.
- Domain normalization: reuse `projectDomain(rootUrl)` from `server/utils/serp-keywords.ts:34` (lowercase, strip `www.`, strip scheme/path — already handles both full URLs and bare domain strings via its try/catch fallback) for both the project's own root domain and user-entered competitor domains. `serp_rankings.items[].domain` values come directly from DataForSEO already normalized (no `www.`, no scheme) — when comparing, also defensively strip a leading `www.` from the item's domain before equality check.
- Migration must be hand-authored as `0026_tracked_competitors.sql`, journal entry `idx: 26`, `tag: "0026_tracked_competitors"`, `when` greater than the groups plan's `1783800000000` (use `1784400000000`), `breakpoints: true`, same style as `0024_serp_rank_tracker.sql`.
- No new DataForSEO calls, no worker changes — derivation reads existing `serp_rankings` rows only.
- Baseline: 8 pre-existing DB-connectivity test failures, 2 pre-existing typecheck errors. No NEW failures.
- `pnpm vitest run <file>`; full suite `pnpm test`; typecheck `pnpm typecheck`.

---

### Task 1: Schema + migration + aggregator blocklist

**Files:**

- Modify: `server/db/schema.postgres.ts` (add two new tables after `trackedKeywords`/`trackedKeywordGroups` block — or immediately after `trackedKeywords` if the keyword-groups plan hasn't run yet in this checkout; place after whichever is last)
- Create: `server/db/migrations/postgres/0026_tracked_competitors.sql`
- Modify: `server/db/migrations/postgres/meta/_journal.json`
- Create: `shared/utils/aggregator-domain-blocklist.ts`
- Test: `server/db/__tests__/tracked-competitors-schema.test.ts`, `shared/utils/__tests__/aggregator-domain-blocklist.test.ts`

**Interfaces:**

- Produces: Drizzle exports `trackedCompetitors`, `trackedCompetitorDeclines`; constant `AGGREGATOR_DOMAIN_BLOCKLIST: readonly string[]`. Consumed by Task 2.

- [ ] **Step 1: Write the failing schema test**

```ts
// server/db/__tests__/tracked-competitors-schema.test.ts
import { describe, expect, it } from "vitest";
import {
  trackedCompetitors,
  trackedCompetitorDeclines,
} from "../schema.postgres";

describe("tracked competitors schema", () => {
  it("defines trackedCompetitors with projectId/domain/label", () => {
    expect(trackedCompetitors.projectId).toBeDefined();
    expect(trackedCompetitors.domain).toBeDefined();
    expect(trackedCompetitors.label).toBeDefined();
  });

  it("defines trackedCompetitorDeclines with projectId/domain", () => {
    expect(trackedCompetitorDeclines.projectId).toBeDefined();
    expect(trackedCompetitorDeclines.domain).toBeDefined();
  });
});
```

- [ ] **Step 2: Write the failing blocklist test**

```ts
// shared/utils/__tests__/aggregator-domain-blocklist.test.ts
import { describe, expect, it } from "vitest";
import { AGGREGATOR_DOMAIN_BLOCKLIST } from "../aggregator-domain-blocklist";

describe("AGGREGATOR_DOMAIN_BLOCKLIST", () => {
  it("includes well-known aggregators and social platforms", () => {
    for (const domain of [
      "facebook.com",
      "instagram.com",
      "linkedin.com",
      "youtube.com",
      "bark.com",
    ]) {
      expect(AGGREGATOR_DOMAIN_BLOCKLIST).toContain(domain);
    }
  });

  it("contains only lowercase, www-free entries", () => {
    for (const domain of AGGREGATOR_DOMAIN_BLOCKLIST) {
      expect(domain).toBe(domain.toLowerCase());
      expect(domain.startsWith("www.")).toBe(false);
    }
  });
});
```

- [ ] **Step 3: Run both tests to verify they fail**

Run: `pnpm vitest run server/db/__tests__/tracked-competitors-schema.test.ts shared/utils/__tests__/aggregator-domain-blocklist.test.ts`
Expected: FAIL — neither export exists yet.

- [ ] **Step 4: Add the schema definitions**

In `server/db/schema.postgres.ts`, after the last `tracked_keyword*` table block, insert:

```ts
export const trackedCompetitors = pgTable(
  "tracked_competitors",
  {
    ...idColumns("tracked_competitors"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    label: text("label"),
    ...timestamps,
  },
  (table) => ({
    projectDomainUnique: uniqueIndex(
      "tracked_competitors_project_domain_unique",
    ).on(table.projectId, table.domain),
    projectIdx: index("tracked_competitors_project_idx").on(table.projectId),
  }),
);

export const trackedCompetitorDeclines = pgTable(
  "tracked_competitor_declines",
  {
    ...idColumns("tracked_competitor_declines"),
    projectId: integer("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    ...timestamps,
  },
  (table) => ({
    projectDomainUnique: uniqueIndex(
      "tracked_competitor_declines_project_domain_unique",
    ).on(table.projectId, table.domain),
    projectIdx: index("tracked_competitor_declines_project_idx").on(
      table.projectId,
    ),
  }),
);
```

- [ ] **Step 5: Add the blocklist constant**

```ts
// shared/utils/aggregator-domain-blocklist.ts
export const AGGREGATOR_DOMAIN_BLOCKLIST = [
  "facebook.com",
  "instagram.com",
  "linkedin.com",
  "youtube.com",
  "wikipedia.org",
  "yelp.com",
  "bark.com",
  "amazon.com",
  "amazon.de",
  "tripadvisor.com",
  "tripadvisor.de",
  "x.com",
  "twitter.com",
  "pinterest.com",
] as const;
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `pnpm vitest run server/db/__tests__/tracked-competitors-schema.test.ts shared/utils/__tests__/aggregator-domain-blocklist.test.ts`
Expected: PASS (4/4).

- [ ] **Step 7: Hand-author the migration SQL**

Read `server/db/migrations/postgres/0024_serp_rank_tracker.sql` for exact formatting first. Create `server/db/migrations/postgres/0026_tracked_competitors.sql`:

```sql
CREATE TABLE IF NOT EXISTS "tracked_competitors" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"domain" text NOT NULL,
	"label" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "tracked_competitors_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tracked_competitor_declines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"cuid" text NOT NULL,
	"project_id" integer NOT NULL,
	"domain" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "tracked_competitor_declines_cuid_unique" UNIQUE("cuid")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tracked_competitors" ADD CONSTRAINT "tracked_competitors_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tracked_competitor_declines" ADD CONSTRAINT "tracked_competitor_declines_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tracked_competitors_project_domain_unique" ON "tracked_competitors" USING btree ("project_id","domain");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tracked_competitors_project_idx" ON "tracked_competitors" USING btree ("project_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tracked_competitor_declines_project_domain_unique" ON "tracked_competitor_declines" USING btree ("project_id","domain");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tracked_competitor_declines_project_idx" ON "tracked_competitor_declines" USING btree ("project_id");
```

- [ ] **Step 8: Append the journal entry**

In `server/db/migrations/postgres/meta/_journal.json`, append after the last entry (idx 24 or 25, whichever is present in this checkout):

```json
{
  "idx": 26,
  "version": "7",
  "when": 1784400000000,
  "tag": "0026_tracked_competitors",
  "breakpoints": true
}
```

Set `idx` to one greater than whatever the current last entry's `idx` actually is in this checkout (26 assumes the keyword-groups migration `idx: 25` already landed — verify by reading the file first).

- [ ] **Step 9: Typecheck + apply migration**

Run: `pnpm typecheck` — only the 2 pre-existing errors.
Apply the migration against the dev/test DB per this project's migrate command (check `package.json` scripts; do not run `db:generate`). If no reachable DB, note that in the report.

- [ ] **Step 10: Commit**

```bash
git add server/db/schema.postgres.ts server/db/migrations/postgres/0026_tracked_competitors.sql server/db/migrations/postgres/meta/_journal.json shared/utils/aggregator-domain-blocklist.ts server/db/__tests__/tracked-competitors-schema.test.ts shared/utils/__tests__/aggregator-domain-blocklist.test.ts
git commit -m "feat(serp): add tracked_competitors schema, migration, and aggregator blocklist"
```

---

### Task 2: Server util — rank derivation, summary, suggestions

**Files:**

- Create: `server/utils/tracked-competitors.ts`
- Test: `server/utils/__tests__/tracked-competitors.test.ts`

**Interfaces:**

- Consumes: `trackedKeywords`, `serpRankings`, `projects` (schema), `projectDomain` (`server/utils/serp-keywords.ts:34`), `AGGREGATOR_DOMAIN_BLOCKLIST` (Task 1), `trackedCompetitors`/`trackedCompetitorDeclines` (Task 1).
- Produces:
  - `type CompetitorKeywordRank = { trackedKeywordCuid: string; keyword: string; rank: number | null }`
  - `resolveCompetitorRanking(projectId: number, normalizedDomain: string): Promise<CompetitorKeywordRank[]>`
  - `summarizeCompetitor(rankings: CompetitorKeywordRank[]): { avgPosition: number | null; visibilityPct: number; overlapCount: number }`
  - `suggestCompetitorDomains(projectId: number): Promise<{ domain: string; occurrenceCount: number }[]>`

Consumed by Task 3's endpoints.

- [ ] **Step 1: Write the failing test**

```ts
// server/utils/__tests__/tracked-competitors.test.ts
import { describe, expect, it } from "vitest";
import { summarizeCompetitor } from "../tracked-competitors";

describe("summarizeCompetitor", () => {
  it("averages position only over keywords where the competitor ranked", () => {
    const result = summarizeCompetitor([
      { trackedKeywordCuid: "a", keyword: "a", rank: 4 },
      { trackedKeywordCuid: "b", keyword: "b", rank: 10 },
      { trackedKeywordCuid: "c", keyword: "c", rank: null },
    ]);
    expect(result.avgPosition).toBe(7);
    expect(result.visibilityPct).toBeCloseTo(66.7, 1);
    expect(result.overlapCount).toBe(2);
  });

  it("returns null avgPosition and 0 visibility when the competitor never ranks", () => {
    const result = summarizeCompetitor([
      { trackedKeywordCuid: "a", keyword: "a", rank: null },
    ]);
    expect(result.avgPosition).toBeNull();
    expect(result.visibilityPct).toBe(0);
    expect(result.overlapCount).toBe(0);
  });

  it("handles an empty keyword set without dividing by zero", () => {
    const result = summarizeCompetitor([]);
    expect(result.avgPosition).toBeNull();
    expect(result.visibilityPct).toBe(0);
    expect(result.overlapCount).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run server/utils/__tests__/tracked-competitors.test.ts`
Expected: FAIL — `ENOENT`.

- [ ] **Step 3: Implement the util**

```ts
// server/utils/tracked-competitors.ts
import { desc, eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import {
  projects,
  serpRankings,
  trackedCompetitorDeclines,
  trackedCompetitors,
  trackedKeywords,
} from "#server/db/schema.postgres";
import { AGGREGATOR_DOMAIN_BLOCKLIST } from "~~/shared/utils/aggregator-domain-blocklist";
import { projectDomain } from "./serp-keywords";

export type CompetitorKeywordRank = {
  trackedKeywordCuid: string;
  keyword: string;
  rank: number | null;
};

function normalizeDomain(input: string): string {
  return projectDomain(input).replace(/^www\./, "");
}

type SerpItem = { rank: number; url: string; domain: string; title: string };

async function latestSerpItemsByKeyword(
  projectId: number,
): Promise<Map<string, { keyword: string; cuid: string; items: SerpItem[] }>> {
  const tracked = await db
    .select({
      cuid: trackedKeywords.cuid,
      keyword: trackedKeywords.keyword,
      serpKeywordId: trackedKeywords.serpKeywordId,
      active: trackedKeywords.active,
    })
    .from(trackedKeywords)
    .where(eq(trackedKeywords.projectId, projectId));

  const activeTracked = tracked.filter((t) => t.active);
  if (activeTracked.length === 0) return new Map();

  const serpKeywordIds = [
    ...new Set(activeTracked.map((t) => t.serpKeywordId)),
  ];
  const rankingRows = await db
    .select({
      serpKeywordId: serpRankings.serpKeywordId,
      items: serpRankings.items,
      date: serpRankings.date,
    })
    .from(serpRankings)
    .where(inArray(serpRankings.serpKeywordId, serpKeywordIds))
    .orderBy(desc(serpRankings.date));

  const latestBySerpKeywordId = new Map<number, SerpItem[]>();
  for (const row of rankingRows) {
    if (latestBySerpKeywordId.has(row.serpKeywordId)) continue;
    latestBySerpKeywordId.set(
      row.serpKeywordId,
      (row.items as SerpItem[]) ?? [],
    );
  }

  const result = new Map<
    string,
    { keyword: string; cuid: string; items: SerpItem[] }
  >();
  for (const t of activeTracked) {
    result.set(t.cuid, {
      keyword: t.keyword,
      cuid: t.cuid,
      items: latestBySerpKeywordId.get(t.serpKeywordId) ?? [],
    });
  }
  return result;
}

export async function resolveCompetitorRanking(
  projectId: number,
  normalizedDomain: string,
): Promise<CompetitorKeywordRank[]> {
  const byKeyword = await latestSerpItemsByKeyword(projectId);
  const results: CompetitorKeywordRank[] = [];
  for (const { keyword, cuid, items } of byKeyword.values()) {
    const match = items.find(
      (item) => normalizeDomain(item.domain) === normalizedDomain,
    );
    results.push({
      trackedKeywordCuid: cuid,
      keyword,
      rank: match?.rank ?? null,
    });
  }
  return results;
}

export function summarizeCompetitor(
  rankings: readonly CompetitorKeywordRank[],
): {
  avgPosition: number | null;
  visibilityPct: number;
  overlapCount: number;
} {
  if (rankings.length === 0)
    return { avgPosition: null, visibilityPct: 0, overlapCount: 0 };

  const ranked = rankings.filter((r) => typeof r.rank === "number");
  const avgPosition =
    ranked.length > 0
      ? Math.round(
          (ranked.reduce((sum, r) => sum + (r.rank as number), 0) /
            ranked.length) *
            10,
        ) / 10
      : null;
  const visibilityPct =
    Math.round((ranked.length / rankings.length) * 1000) / 10;

  return { avgPosition, visibilityPct, overlapCount: ranked.length };
}

export async function suggestCompetitorDomains(
  projectId: number,
): Promise<{ domain: string; occurrenceCount: number }[]> {
  const [project] = await db
    .select({ rootUrl: projects.rootUrl })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  const ownDomain = project ? normalizeDomain(project.rootUrl) : "";

  const [existing, declined] = await Promise.all([
    db
      .select({ domain: trackedCompetitors.domain })
      .from(trackedCompetitors)
      .where(eq(trackedCompetitors.projectId, projectId)),
    db
      .select({ domain: trackedCompetitorDeclines.domain })
      .from(trackedCompetitorDeclines)
      .where(eq(trackedCompetitorDeclines.projectId, projectId)),
  ]);
  const excluded = new Set<string>([
    ownDomain,
    ...existing.map((e) => e.domain),
    ...declined.map((d) => d.domain),
    ...AGGREGATOR_DOMAIN_BLOCKLIST,
  ]);

  const byKeyword = await latestSerpItemsByKeyword(projectId);
  const occurrenceByDomain = new Map<string, number>();
  for (const { items } of byKeyword.values()) {
    const domainsSeenThisKeyword = new Set(
      items.map((item) => normalizeDomain(item.domain)),
    );
    for (const domain of domainsSeenThisKeyword) {
      if (excluded.has(domain)) continue;
      occurrenceByDomain.set(domain, (occurrenceByDomain.get(domain) ?? 0) + 1);
    }
  }

  return [...occurrenceByDomain.entries()]
    .filter(([, count]) => count >= 3)
    .map(([domain, occurrenceCount]) => ({ domain, occurrenceCount }))
    .sort((a, b) => b.occurrenceCount - a.occurrenceCount);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run server/utils/__tests__/tracked-competitors.test.ts`
Expected: PASS (3/3).

- [ ] **Step 5: Typecheck + commit**

Run: `pnpm typecheck` — only the 2 pre-existing errors. Verify `serpRankings.items`'s Drizzle-inferred type (`jsonb` is typically inferred as `unknown` — the `as SerpItem[]` cast in `latestSerpItemsByKeyword` may need adjustment to match how other call sites in `server/utils/serp-keywords.ts` already cast this same column; check `toFeatures(latest.features)`-style existing casts nearby for the established pattern and match it).

```bash
git add server/utils/tracked-competitors.ts server/utils/__tests__/tracked-competitors.test.ts
git commit -m "feat(serp): add competitor rank derivation, summary, and suggestion utilities"
```

---

### Task 3: Endpoints

**Files:**

- Create: `server/api/projects/[cuid]/competitors/index.get.ts`
- Create: `server/api/projects/[cuid]/competitors/index.post.ts`
- Create: `server/api/projects/[cuid]/competitors/[id].delete.ts`
- Create: `server/api/projects/[cuid]/competitors/suggestions.get.ts`
- Create: `server/api/projects/[cuid]/competitors/suggestions/[domain]/decline.post.ts`
- Test: `server/api/projects/__tests__/competitors-endpoints.test.ts`

**Interfaces:**

- Consumes: `resolveOwnedProject` (`server/utils/keyword-groups.ts`), `resolveCompetitorRanking`/`summarizeCompetitor`/`suggestCompetitorDomains` (Task 2), `trackedCompetitors`/`trackedCompetitorDeclines` (Task 1).
- Produces: 5 REST endpoints consumed by Task 4's frontend.
  - `CompetitorDto = { id: string; domain: string; label: string | null; avgPosition: number | null; visibilityPct: number; overlapCount: number }`

- [ ] **Step 1: Write the failing test**

```ts
// server/api/projects/__tests__/competitors-endpoints.test.ts
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

function read(rel: string) {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
}

describe("competitors endpoints", () => {
  it("GET / lists tracked competitors with derived metrics", () => {
    const src = read("../[cuid]/competitors/index.get.ts");
    expect(src).toContain("resolveOwnedProject");
    expect(src).toContain("summarizeCompetitor");
  });

  it("POST / normalizes and inserts a domain", () => {
    const src = read("../[cuid]/competitors/index.post.ts");
    expect(src).toContain("resolveOwnedProject");
    expect(src).toContain("insert(trackedCompetitors)");
  });

  it("DELETE /[id] removes a tracked competitor", () => {
    const src = read("../[cuid]/competitors/[id].delete.ts");
    expect(src).toContain("delete(trackedCompetitors)");
  });

  it("GET /suggestions returns ranked domain suggestions", () => {
    const src = read("../[cuid]/competitors/suggestions.get.ts");
    expect(src).toContain("suggestCompetitorDomains");
  });

  it("POST /suggestions/[domain]/decline persists a decline", () => {
    const src = read(
      "../[cuid]/competitors/suggestions/[domain]/decline.post.ts",
    );
    expect(src).toContain("insert(trackedCompetitorDeclines)");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run server/api/projects/__tests__/competitors-endpoints.test.ts`
Expected: FAIL — `ENOENT` on all 5 files.

- [ ] **Step 3: Implement `GET /competitors`**

```ts
// server/api/projects/[cuid]/competitors/index.get.ts
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { trackedCompetitors } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import {
  resolveCompetitorRanking,
  summarizeCompetitor,
} from "#server/utils/tracked-competitors";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);

  const rows = await db
    .select({
      cuid: trackedCompetitors.cuid,
      domain: trackedCompetitors.domain,
      label: trackedCompetitors.label,
    })
    .from(trackedCompetitors)
    .where(eq(trackedCompetitors.projectId, project.id));

  const competitors = await Promise.all(
    rows.map(async (row) => {
      const rankings = await resolveCompetitorRanking(project.id, row.domain);
      const summary = summarizeCompetitor(rankings);
      return { id: row.cuid, domain: row.domain, label: row.label, ...summary };
    }),
  );

  return { competitors };
});
```

- [ ] **Step 4: Implement `POST /competitors`**

```ts
// server/api/projects/[cuid]/competitors/index.post.ts
import { z } from "zod";

import { db } from "#server/db";
import { trackedCompetitors } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import { projectDomain } from "#server/utils/serp-keywords";

const bodySchema = z.object({
  domain: z.string().trim().min(1).max(255),
  label: z.string().trim().max(120).optional(),
});

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);

  const body = await readValidatedBody(event, bodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  const domain = projectDomain(body.data.domain).replace(/^www\./, "");

  try {
    const rows = await db
      .insert(trackedCompetitors)
      .values({ projectId: project.id, domain, label: body.data.label ?? null })
      .returning({
        id: trackedCompetitors.cuid,
        domain: trackedCompetitors.domain,
        label: trackedCompetitors.label,
      });
    return { competitor: rows[0] };
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === "23505")
      throw createError({
        statusCode: 409,
        statusMessage: "Domain wird bereits getrackt",
      });
    throw error;
  }
});
```

- [ ] **Step 5: Implement `DELETE /competitors/[id]`**

```ts
// server/api/projects/[cuid]/competitors/[id].delete.ts
import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { trackedCompetitors } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);
  const id = getRouterParam(event, "id") as string;

  const [row] = await db
    .select({ id: trackedCompetitors.id })
    .from(trackedCompetitors)
    .where(
      and(
        eq(trackedCompetitors.cuid, id),
        eq(trackedCompetitors.projectId, project.id),
      ),
    )
    .limit(1);
  if (!row) throw createError({ statusCode: 404 });

  await db.delete(trackedCompetitors).where(eq(trackedCompetitors.id, row.id));
  return { ok: true };
});
```

- [ ] **Step 6: Implement `GET /competitors/suggestions`**

```ts
// server/api/projects/[cuid]/competitors/suggestions.get.ts
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import { suggestCompetitorDomains } from "#server/utils/tracked-competitors";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);
  const suggestions = await suggestCompetitorDomains(project.id);
  return { suggestions };
});
```

- [ ] **Step 7: Implement `POST /competitors/suggestions/[domain]/decline`**

```ts
// server/api/projects/[cuid]/competitors/suggestions/[domain]/decline.post.ts
import { db } from "#server/db";
import { trackedCompetitorDeclines } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);
  const domain = decodeURIComponent(getRouterParam(event, "domain") as string);

  await db
    .insert(trackedCompetitorDeclines)
    .values({ projectId: project.id, domain })
    .onConflictDoNothing();

  return { ok: true };
});
```

- [ ] **Step 8: Run test to verify it passes**

Run: `pnpm vitest run server/api/projects/__tests__/competitors-endpoints.test.ts`
Expected: PASS (5/5).

- [ ] **Step 9: Typecheck + commit**

Run: `pnpm typecheck` — only the 2 pre-existing errors.

```bash
git add server/api/projects/\[cuid\]/competitors server/api/projects/__tests__/competitors-endpoints.test.ts
git commit -m "feat(serp): add competitor tracking CRUD, suggestions, and decline endpoints"
```

---

### Task 4: `competitors/index.vue` frontend

**Files:**

- Modify: `app/pages/project/[project]/serp-tracking/competitors/index.vue` (full rewrite from stub)
- Test: `app/pages/project-serp-competitors.test.ts` (new)

**Interfaces:**

- Consumes: `GET /competitors`, `POST /competitors`, `DELETE /competitors/[id]`, `GET /competitors/suggestions`, `POST /competitors/suggestions/[domain]/decline` (Task 3).

- [ ] **Step 1: Write the failing test**

```ts
// app/pages/project-serp-competitors.test.ts
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL(
      "./project/[project]/serp-tracking/competitors/index.vue",
      import.meta.url,
    ),
  ),
  "utf8",
);

describe("competitors page", () => {
  it("is an auth-guarded app-layout page", () => {
    expect(source).toContain('middleware: "auth"');
    expect(source).toContain('layout: "app"');
  });

  it("fetches tracked competitors and suggestions", () => {
    expect(source).toContain("/competitors");
    expect(source).toContain("/competitors/suggestions");
  });

  it("offers add, remove, and decline actions", () => {
    expect(source).toContain('method: "POST"');
    expect(source).toContain('method: "DELETE"');
    expect(source).toContain("decline");
  });

  it("renders a domain input and a tracked-competitors table", () => {
    expect(source).toContain('type="text"');
    expect(source).toContain("Sichtbarkeit");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm vitest run app/pages/project-serp-competitors.test.ts`
Expected: FAIL — current stub is static, no fetches/actions.

- [ ] **Step 3: Implement the page**

```vue
<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app", title: "Competitors" });

type CompetitorDto = {
  id: string;
  domain: string;
  label: string | null;
  avgPosition: number | null;
  visibilityPct: number;
  overlapCount: number;
};
type Suggestion = { domain: string; occurrenceCount: number };

const route = useRoute();
const localePath = useLocalePath();
const projectId = route.params.project as string;

const { data, refresh } = await useAsyncData(
  `tracked-competitors:${projectId}`,
  () =>
    $fetch<{ competitors: CompetitorDto[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/competitors`,
    ),
  { default: () => ({ competitors: [] }) },
);

const { data: suggestionsData, refresh: refreshSuggestions } =
  await useAsyncData(
    `tracked-competitors-suggestions:${projectId}`,
    () =>
      $fetch<{ suggestions: Suggestion[] }>(
        `/api/projects/${encodeURIComponent(projectId)}/competitors/suggestions`,
      ),
    { default: () => ({ suggestions: [] }) },
  );

const domainInput = ref("");
const labelInput = ref("");
const submitting = ref(false);
const errorMessage = ref<string | null>(null);

async function addCompetitor(domain: string, label?: string) {
  submitting.value = true;
  errorMessage.value = null;
  try {
    await $fetch(`/api/projects/${encodeURIComponent(projectId)}/competitors`, {
      method: "POST",
      body: { domain, label },
    });
    domainInput.value = "";
    labelInput.value = "";
    await Promise.all([refresh(), refreshSuggestions()]);
  } catch {
    errorMessage.value = "Hinzufügen fehlgeschlagen.";
  } finally {
    submitting.value = false;
  }
}

async function removeCompetitor(competitor: CompetitorDto) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/competitors/${encodeURIComponent(competitor.id)}`,
    {
      method: "DELETE",
    },
  );
  await refresh();
}

async function declineSuggestion(suggestion: Suggestion) {
  await $fetch(
    `/api/projects/${encodeURIComponent(projectId)}/competitors/suggestions/${encodeURIComponent(suggestion.domain)}/decline`,
    { method: "POST" },
  );
  await refreshSuggestions();
}

const crumbs = computed(() => [
  { label: "Performance", to: localePath(`/project/${projectId}`) },
  { label: "Competitors" },
]);
</script>

<template>
  <div class="prototype-screen">
    <AppPrototypePageHeader title="Competitors" :crumbs="crumbs" />
    <section class="prototype-content space-y-6">
      <div
        v-if="suggestionsData.suggestions.length > 0"
        class="prototype-card space-y-2 p-4"
      >
        <h2 class="text-sm font-semibold">Vorgeschlagene Konkurrenten</h2>
        <ul class="divide-y divide-border">
          <li
            v-for="s in suggestionsData.suggestions"
            :key="s.domain"
            class="flex items-center justify-between py-2 text-sm"
          >
            <span
              >{{ s.domain }}
              <span class="text-xs text-muted-foreground"
                >({{ s.occurrenceCount }} Treffer)</span
              ></span
            >
            <span class="flex gap-2">
              <Button size="sm" @click="addCompetitor(s.domain)"
                >Hinzufügen</Button
              >
              <Button variant="outline" size="sm" @click="declineSuggestion(s)"
                >Ablehnen</Button
              >
            </span>
          </li>
        </ul>
      </div>

      <div class="prototype-card space-y-3 p-4">
        <h2 class="text-sm font-semibold">Konkurrenten hinzufügen</h2>
        <div class="flex flex-wrap items-end gap-3">
          <div class="space-y-1">
            <label for="competitor-domain" class="text-xs font-medium"
              >Domain</label
            >
            <input
              id="competitor-domain"
              v-model="domainInput"
              type="text"
              placeholder="konkurrent.de"
              class="h-8 w-56 rounded-sm border border-border bg-secondary px-3 text-sm"
            />
          </div>
          <div class="space-y-1">
            <label for="competitor-label" class="text-xs font-medium"
              >Label (optional)</label
            >
            <input
              id="competitor-label"
              v-model="labelInput"
              type="text"
              class="h-8 w-40 rounded-sm border border-border bg-secondary px-3 text-sm"
            />
          </div>
          <Button
            :disabled="submitting || !domainInput.trim()"
            @click="addCompetitor(domainInput, labelInput || undefined)"
          >
            Hinzufügen
          </Button>
        </div>
        <p v-if="errorMessage" class="text-xs text-destructive">
          {{ errorMessage }}
        </p>
      </div>

      <div class="prototype-card overflow-hidden">
        <table v-if="data.competitors.length > 0" class="w-full text-sm">
          <thead>
            <tr
              class="border-b border-border text-left text-xs text-muted-foreground"
            >
              <th class="px-4 py-2">Domain</th>
              <th class="px-4 py-2">Label</th>
              <th class="px-4 py-2 text-right">Ø-Position</th>
              <th class="px-4 py-2 text-right">Sichtbarkeit</th>
              <th class="px-4 py-2 text-right">Overlap</th>
              <th class="px-4 py-2"></th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="c in data.competitors"
              :key="c.id"
              class="border-b border-border last:border-0"
            >
              <td class="px-4 py-2 font-medium">{{ c.domain }}</td>
              <td class="px-4 py-2 text-muted-foreground">
                {{ c.label ?? "—" }}
              </td>
              <td class="px-4 py-2 text-right">{{ c.avgPosition ?? "—" }}</td>
              <td class="px-4 py-2 text-right">{{ c.visibilityPct }}%</td>
              <td class="px-4 py-2 text-right">{{ c.overlapCount }}</td>
              <td class="px-4 py-2">
                <Button variant="outline" size="sm" @click="removeCompetitor(c)"
                  >Entfernen</Button
                >
              </td>
            </tr>
          </tbody>
        </table>
        <p v-else class="px-4 py-6 text-sm text-muted-foreground">
          Noch keine Competitors. Wettbewerber-Tracking folgt in Kürze.
        </p>
      </div>
    </section>
  </div>
</template>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm vitest run app/pages/project-serp-competitors.test.ts`
Expected: PASS (4/4).

- [ ] **Step 5: Typecheck + full suite**

Run: `pnpm typecheck` — only the 2 pre-existing errors.
Run: `pnpm test` — no new failures vs the 8 pre-existing DB-connectivity baseline.

- [ ] **Step 6: Commit**

```bash
git add app/pages/project/\[project\]/serp-tracking/competitors/index.vue app/pages/project-serp-competitors.test.ts
git commit -m "feat(serp): build competitor tracking page with suggestions, add/remove, and decline"
```
