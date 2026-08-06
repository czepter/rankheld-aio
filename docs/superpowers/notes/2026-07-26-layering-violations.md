# Layering violation baseline

Rules are `warn` until sub-project 3 completes, then flip to `error` **for the
paths those sub-projects actually cleaned** — not repository-wide. Workers are
out of scope (sub-project 5, deferred).

Target: this count only ever goes down.

## Progress

| Point                                                                                    | Warnings |
| ---------------------------------------------------------------------------------------- | -------- |
| Sub-project 0 (baseline)                                                                 | 99       |
| After sub-project 1 (projects & sync)                                                    | 97       |
| After sub-project 2 (performance reads)                                                  | 85       |
| After sub-project 3 (annotations/target-pages/MCP), rule flipped to `error` for 15 files | 81       |
| After sub-project 4 (SERP), Task 7 — 25 more files flipped to `error`                    | 31       |

Sub-project 2 cleared all six GSC read endpoints (`overview`, `queries`,
`queries/[query]`, `pages`, `pages/[slug]`, `performance/daily-details`) and the
MCP performance tool. Those endpoints went from 3,049 combined lines to 177 and
now import no database module at all.

## What the remaining 85 warnings actually are

Counted 2026-07-27 across 43 files. **Most of them belong to no planned
sub-project**, which was not visible when the 99-file baseline was first taken:

| Owner                                                                                  | Files | Status                                         |
| -------------------------------------------------------------------------------------- | ----- | ---------------------------------------------- |
| SERP / tracked-keywords / competitors                                                  | 18    | Sub-projects 4-5 — deferred by the design spec |
| Annotations, sync events, MCP handlers, target pages                                   | 3     | Sub-project 3 — planned                        |
| OAuth + GSC connections, CWV, events (SSE), keyword & page groups, admin, MCP consents | 22    | **Unplanned** — no sub-project covers these    |

Consequence for sub-project 3's final task: flipping the rules to `error`
repository-wide would fail the build on day one. The flip must be scoped to the
directories sub-projects 1-3 actually cleaned, with the rest left as warnings
until someone schedules them. Flipping with a long ignore list would be worse
than not flipping — it makes the boundary look enforced while exempting half
the surface.

Known bypass: the rule matches exact import specifiers only (`#server/db`,
`#server/db/schema.postgres`), so a relative import (e.g. `../../db`) or a
deeper specifier (e.g. `#server/db/index`) is not caught and would not add to
this count. Sub-projects 1-3 should watch for those forms while cleaning up
the paths listed below.

## Baseline count

`npx eslint server/api server/utils/mcp` reports **99** `no-restricted-imports`
warnings across **50** files: **45** under `server/api/**` and **5** under
`server/utils/mcp/**`. Most files import both `#server/db` and
`#server/db/schema.postgres` (2 warnings each); one file imports only one of
the two.

## Update: end of sub-project 1 (projects)

`npx eslint server/api server/utils/mcp` now reports **97** `no-restricted-imports`
warnings across **49** files (down from the 99/50 baseline above).

Sub-project 1 cleared exactly one file from the list: `server/api/projects/index.get.ts`
(its 2 warnings — one for `#server/db`, one for `#server/db/schema.postgres` —
are gone; the endpoint now goes through `server/services/projects/list.ts` and
`server/repositories/*.ts` instead of importing Drizzle directly).

The count did not drop further because `server/utils/mcp/tools/handlers.ts`
still imports `#server/db` directly for its performance, annotations and
sync-events repositories. Those belong to sub-projects 2 and 3 respectively
(this sub-project only extracted the project-list/sync-status path); the
`projectRepository` portion of `handlers.ts` was moved onto the service layer,
but the file as a whole still has other Drizzle-importing repositories inline,
so it remains on the violations list until those sub-projects land.

## Per-file list (sorted)

- server/api/account/mcp/consents/[id].delete.ts
- server/api/admin/page-status-checks.post.ts
- server/api/gsc/connections/[id]/sites.get.ts
- server/api/gsc/oauth-callback.get.ts
- server/api/gsc/oauth-start.get.ts
- server/api/projects/[cuid]/annotations.get.ts
- server/api/projects/[cuid]/competitors/[id].delete.ts
- server/api/projects/[cuid]/competitors/index.get.ts
- server/api/projects/[cuid]/competitors/index.post.ts
- server/api/projects/[cuid]/competitors/suggestions/[domain]/decline.post.ts
- server/api/projects/[cuid]/cwv.get.ts
- server/api/projects/[cuid]/events.get.ts
- server/api/projects/[cuid]/groups/[groupId].delete.ts
- server/api/projects/[cuid]/groups/[groupId].get.ts
- server/api/projects/[cuid]/groups/[groupId].put.ts
- server/api/projects/[cuid]/groups/index.post.ts
- server/api/projects/[cuid]/overview.get.ts
- server/api/projects/[cuid]/page-groups/[groupId].delete.ts
- server/api/projects/[cuid]/page-groups/[groupId].put.ts
- server/api/projects/[cuid]/page-groups/index.post.ts
- server/api/projects/[cuid]/pages.get.ts
- server/api/projects/[cuid]/pages/[slug].get.ts
- server/api/projects/[cuid]/pages/options.get.ts
- server/api/projects/[cuid]/performance/daily-details.get.ts
- server/api/projects/[cuid]/queries.get.ts
- server/api/projects/[cuid]/queries/[query].get.ts
- server/api/projects/[cuid]/rankings.get.ts
- server/api/projects/[cuid]/serp-trend.get.ts
- server/api/projects/[cuid]/sitemaps.get.ts
- server/api/projects/[cuid]/tracked-keyword-groups/[groupId].delete.ts
- server/api/projects/[cuid]/tracked-keyword-groups/[groupId].get.ts
- server/api/projects/[cuid]/tracked-keyword-groups/[groupId].patch.ts
- server/api/projects/[cuid]/tracked-keyword-groups/index.get.ts
- server/api/projects/[cuid]/tracked-keyword-groups/index.post.ts
- server/api/projects/[cuid]/tracked-keywords/[id].get.ts
- server/api/projects/[cuid]/tracked-keywords/[id].patch.ts
- server/api/projects/[cuid]/tracked-keywords/[id]/history.get.ts
- server/api/projects/[cuid]/tracked-keywords/[id]/snapshot.get.ts
- server/api/projects/[cuid]/tracked-keywords/bulk-frequency.post.ts
- server/api/projects/[cuid]/tracked-keywords/index.get.ts
- server/api/projects/[cuid]/tracked-keywords/index.post.ts
- server/api/projects/count.get.ts
- server/api/projects/index.get.ts
- server/api/projects/index.post.ts
- server/api/resend-verification.post.ts
- server/utils/mcp/admin/audit.ts
- server/utils/mcp/admin/tools/task-events.ts
- server/utils/mcp/audit.ts
- server/utils/mcp/oauth-store.ts
- server/utils/mcp/tools/handlers.ts

## Sub-project 3, Task 7: the rule flips from advisory to enforced (2026-07-27)

As of 2026-07-27, `npx eslint server/api server/utils/mcp` reports **81**
`no-restricted-imports` warnings (down from 85) across **41** files, plus 19
pre-existing unrelated `import/first` errors (see below — unchanged). The
2-warning drop is `server/utils/mcp/tools/handlers.ts`, which lost its last
direct import (`server/utils/project-keyword-target-pages.ts`, itself retired
this task) when `set_keyword_target_page` was rewired onto
`server/services/performance/target-pages.ts`.

**The rule is now `error` for exactly the 15 files verified to carry zero
warnings and traceable to a "serve ... from the service layer" refactor
commit** (`eslint.config.mjs`, the block above the general `server/services/**`
block):

- `server/api/projects/index.get.ts` — sub-project 1
- `server/api/projects/[cuid]/overview.get.ts`
- `server/api/projects/[cuid]/queries.get.ts`
- `server/api/projects/[cuid]/queries/[query].get.ts`
- `server/api/projects/[cuid]/pages.get.ts`
- `server/api/projects/[cuid]/pages/[slug].get.ts`
- `server/api/projects/[cuid]/performance/daily-details.get.ts`
- `server/utils/mcp/tools/performance.ts` — sub-project 2
- `server/api/projects/[cuid]/annotations.get.ts`
- `server/api/projects/[cuid]/annotations.post.ts`
- `server/api/projects/[cuid]/annotations/[annotationCuid].put.ts`
- `server/api/projects/[cuid]/annotations/timeline.get.ts`
- `server/api/projects/[cuid]/queries/[query]/target-page.patch.ts`
- `server/api/projects/[cuid]/queries/[query]/target-page.delete.ts`
- `server/utils/mcp/tools/handlers.ts` — sub-project 3

Verified the flip actually fires, not just exists: temporarily added
`import { db } from "#server/db"` and
`import { projects } from "#server/db/schema.postgres"` to
`server/api/projects/index.get.ts` (now in the error-scoped list), ran
`npx eslint`, confirmed both produced errors (not warnings), then reverted
and confirmed `git status` was clean.

**The general `server/api/**`/`server/utils/mcp/**` rule stays at `warn`.**
The remaining 41 warning-files break down as:

| Owner                                                                                  | Files | Status                                                            |
| -------------------------------------------------------------------------------------- | ----- | ----------------------------------------------------------------- |
| SERP / tracked-keywords / competitors                                                  | 18    | Deferred to sub-projects 4-5                                      |
| OAuth + GSC connections, CWV, events (SSE), keyword & page groups, admin, MCP consents | 22    | **Unplanned** — no sub-project covers these; nobody owns them yet |
| Everything else (`server/utils/mcp/admin/**`)                                          | 1     | Unplanned admin/audit tooling                                     |

Deliberately excluded from the error-scoped list despite currently showing
zero warnings: `server/api/projects/[cuid]/index.delete.ts`,
`gsc-connect.*`, `gsc-sync.post.ts`, `groups/**`, `page-groups/**`,
`serp-defaults.*`, `competitors/suggestions.get.ts`,
`server/api/projects/[cuid]/syncs.get.ts`,
`server/api/projects/[cuid]/syncs/events.get.ts`,
`server/api/user/properties/*`, and everything under `server/api/admin`,
`server/api/oauth`, `server/api/dataforseo`, `server/api/auth`. These are
clean by original design (checked via `git log --follow` — no
"serve ... from the service layer" refactor commit touches them; they never
imported the database directly in the first place), not because any of the
three sub-projects verified and cleaned them. Flipping them to `error` would
overclaim what this programme actually checked.

## Known pre-existing, unrelated lint failures

`npx eslint server/api server/utils/mcp` currently exits **1**, not 0. This is
caused entirely by 18 pre-existing `import/first` errors in five
`__tests__/*.test.ts` files under `server/utils/mcp/**` (a `vi.mock(...)` call
placed before a later `import`, a common Vitest hoisting pattern that this
project's existing lint config flags). These errors are unrelated to the two
new layering rules added in this task — they were confirmed present on the
pre-task commit (`dcf8143`) via `git stash`, and this task's rules add zero
errors (only the 99 warnings above). Fixing them is out of scope here (this
task adds lint config and this document only); flagging so a future cleanup
task picks it up.

## Sub-project 4 (SERP), Task 7: 25 more files flip to `error` (2026-07-27)

`npx eslint server/api server/utils/mcp` now reports **31**
`no-restricted-imports` warnings across **16** files (down from 81/41).

The rule flips to `error` for exactly the 25 competitors/groups/page-groups/
tracked-keyword-groups/tracked-keywords/rankings/serp-trend adapter files
sub-project 4 verified clean (zero warnings, importing only
`#server/services/*`) — see the list in `eslint.config.mjs`. This includes
`competitors/suggestions.get.ts`, rewired this task off
`server/utils/tracked-competitors.ts` and `server/utils/keyword-groups.ts`'s
`resolveOwnedProject` onto `server/services/serp/competitors.ts` +
`server/services/projects/ownership.ts`'s `requireOwnedProject`.

Verified the flip actually fires, on a **bracketed** path this time (the
sub-project 3 postmortem above is about exactly this mistake): temporarily
injected `#server/db` and `#server/db/schema.postgres` imports into
`tracked-keywords/[id].patch.ts`, ran eslint, confirmed both produced errors
(not warnings), reverted, confirmed `git status` clean.

**Deliberately left off the error-scoped list, and off the warning count
above, despite touching this task:**

- `server/api/admin/dataforseo/tracked-keywords/[id].patch.ts` — id-based,
  admin-only, not project-scoped; does not fit `requireOwnedProject`. Stays on
  a direct `db`/schema import by design (see its characterization itest). It
  was never in the 81/41 warning count either — it imports via the `~~/server/db`
  Nuxt-root alias, not the `#server/db` specifier the rule matches (the "known
  bypass" this document flagged back at the 99/50 baseline).
- `server/api/projects/[cuid]/groups/index.get.ts`,
  `groups/suggestions.get.ts`, `page-groups/index.get.ts`,
  `page-groups/[groupId].get.ts` — a separate, still-unfinished migration
  front (GSC-based keyword/page grouping, distinct from SERP tracked-keyword
  groups) that this task did not touch: their mutation siblings
  (`index.post`, `[groupId].put/delete`) were already rewired onto "the
  groups service" before this task started, but these four GET/list/suggestions
  endpoints still call `server/utils/keyword-groups.ts` directly. They never
  imported `#server/db` themselves (all db access is behind that utils file),
  so they were never in this warning count and adding them to the
  error-scoped list would not change eslint's output — but they are not
  "cleaned" in the service-layer sense either. No sub-project currently owns
  finishing this migration.

**What retired vs. survived (Task 7's own retirement pass):**

- `server/utils/tracked-competitors.ts` and `server/utils/tracked-keyword-groups.ts`
  are deleted — fully dead once `competitors/suggestions.get.ts` was rewired.
- `server/utils/serp-keywords.ts` and `server/utils/tracked-keyword-group-resolve.ts`
  **survive**: both are still imported (directly or transitively) by the
  admin endpoint above.
- `server/utils/keyword-groups.ts` and `server/utils/keyword-group-list-metrics.ts`
  **survive**: real importers remain in the unfinished GSC groups/page-groups
  migration front described above, entirely outside this task's or any
  planned sub-project's scope.
- `server/utils/serp-volume-pending.ts` **survives** as previously documented
  — consumed by `server/workers/processors/serp-volume-enqueue.ts`
  (sub-project 5).

**Remaining 16 warning-files, by owner:**

| Owner                                                                                                                                               | Files                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sub-project 5 (workers) + the ~6 unplanned adapters called out in the sub-project 4 plan: GSC OAuth, CWV, SSE events, sitemaps, admin, MCP consents | `server/api/gsc/oauth-callback.get.ts`, `server/api/gsc/oauth-start.get.ts`, `server/api/gsc/connections/[id]/sites.get.ts`, `server/api/projects/[cuid]/cwv.get.ts`, `server/api/projects/[cuid]/events.get.ts`, `server/api/projects/[cuid]/sitemaps.get.ts`, `server/api/admin/page-status-checks.post.ts`, `server/api/account/mcp/consents/[id].delete.ts` |
| Unplanned — no sub-project covers these; nobody owns them yet                                                                                       | `server/api/projects/[cuid]/pages/options.get.ts`, `server/api/projects/count.get.ts`, `server/api/projects/index.post.ts`, `server/api/resend-verification.post.ts`, `server/utils/mcp/admin/audit.ts`, `server/utils/mcp/admin/tools/task-events.ts`, `server/utils/mcp/audit.ts`, `server/utils/mcp/oauth-store.ts`                                          |

This task adds no new unplanned files to the count — every file above was
already unowned before Task 7 started.

---

## Closed, 2026-07-28

**Final count: zero.**

```
npx eslint server/api server/utils/mcp server/workers
  no-restricted-imports: 0 errors, 0 warnings
```

Every file in the table above is migrated. The rule that reports this now runs
at `error` across `server/api/**`, `server/utils/mcp/**` and `server/workers/**`
with **no ignore list** beyond test files — the per-file allowlist that tracked
which adapters had been cleaned is deleted, because the answer is all of them.

Enforcement began with commit `c9d6ff1` (the flip) on branch
`feat/service-layer-workers`, merged to `dev` as `d207658`.

### How to keep it there

The rule is only as good as its coverage, and this one was wrong about its own
coverage for most of the programme's life. It reported **31 violations when 83
existed**. Three blind spots, each worth remembering because they generalise:

1. **`server/workers/**` was in no rule block's `files` glob at all.** Not a
   specifier trick — the rule simply never looked there, hiding 15 files.
2. **`paths` matches EXACT specifier strings.** `#server/db`, `~~/server/db` and
   a relative `../../db` are three separate holes into one module. Banning a
   module by name only works if you enumerate every name it can be reached by;
   that is what the `patterns` entry exists for.
3. **ESLint reads `[cuid]` in a glob as a character class.** An unescaped path
   for `server/api/projects/[cuid]/**` silently matches nothing. Escape them.

So: if you add a new adapter root, add it to the `files` glob. If you add a new
alias for the database module, add it to `paths` _and_ `patterns`. And whenever
you touch this rule, **probe it in both directions** — write a file that
violates it, watch it error, then confirm a clean file stays silent. This
programme shipped four guards that could not fail, and this rule was one of
them. A check that cannot fail is worse than no check, because it gets believed.

### Modules retired at the close

- `server/utils/serp-keywords.ts` (965 lines) — the file carried as a permanent
  architectural exception because the admin tracked-keywords PATCH endpoint was
  id-based with no project owner to resolve. That framing was wrong: there was
  no ownership check to bypass, so the endpoint needed one repository function
  returning `{id, serpKeywordId}`, not a design decision.
- `server/utils/cache.ts` — zero importers.
- `server/utils/serp-volume-pending.ts` — its logic was duplicated in
  `serp-keyword.repo.ts`; the worker now imports the service.
