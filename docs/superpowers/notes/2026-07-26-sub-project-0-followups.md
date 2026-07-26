# Sub-project 0 follow-ups

Carried out of the harness build (branch `feat/service-layer-harness`, 2026-07-26). Nothing here blocked
that branch; each item is either deferred by decision or belongs to a later sub-project.

## Product findings in pre-existing code

**`GET /api/projects` returns `clicks` and `impressions` as strings.** Postgres `SUM()` returns bigint and
`postgres-js` maps it to a string to avoid precision loss; the endpoint passes it through. `avgCtr` and
`avgPosition` are numbers because JS computes them. The bare-project path returns numeric `0`, so the type
varies by row. Any frontend arithmetic on `clicks` is string concatenation. Deliberately frozen in the
characterization snapshot — fixing it means re-recording that snapshot on purpose, with a note.

**Host-timezone bug in `server/utils/project-sync-status.ts`** (merged to `dev` in d449923). The
`sql\`MAX(...)\`` aggregates come back as naive strings (`"2026-07-14 03:05:00"`), which `toDate()` feeds to
`new Date()` — parsed in host-local time — while `property.lastSyncAt` arrives as a driver-built `Date`.
Comparing them mixes two clocks, so on a UTC+2 machine a genuinely newer `gsc_daily.fetched_at` can lose to
an older `last_sync_at`. `latestSyncAt` can therefore report the wrong time or pick the wrong source.

Fix during sub-project 1, which relocates this module into the service layer. **The characterization
snapshot gives no signal either way**: the integration project pins `TZ=UTC`, so the snapshot is
byte-identical whether the bug is fixed or not. Verify this one with a targeted test, not the snapshot.

## Harness caveats for later sub-projects

**The endpoint mock only supports `event.headers`.** `server/test/endpoint.ts`'s `buildEvent` is proven
faithful only for endpoints that read headers alone (`index.get.ts` does). Sub-project 2 targets
`overview.get.ts`, `queries.get.ts`, `pages/[slug].get.ts` and others that use `getQuery`/`getRouterParam` —
`buildEvent` must be extended before their snapshots can be trusted. Nothing currently enforces this;
consider a throwing stub for the unsupported helpers so misuse fails loudly instead of silently returning
undefined.

**The unsorted-order snapshot is empirical, not contractual.** `index.get.ts` has no `ORDER BY`, so SQL
guarantees no ordering. With a truncated table and two fresh inserts, Postgres does a sequential heap scan
and returns insertion order reliably — but an added index, a planner change, or a larger fixture could flip
it. If it ever flakes, delete that snapshot rather than chasing it.

**The ESLint adapter rule matches exact specifiers only.** A relative `../../db` or a deeper
`#server/db/index` bypasses it. No alternate alias maps to that directory today (no `package.json#imports`;
`#server` comes from Nuxt layer aliasing), so real-world risk is low — but watch for those forms while
migrating.

**The unit project has no `DATABASE_URL` isolation.** Locally, unit tests inherit the real dev URL. That is
exactly how four misclassified tests silently wrote to the dev database for months (found and fixed in
Task 8). Only CI catches a recurrence, via its placeholder. Consider a unit setupFile forcing the dead
placeholder.

**Guards are suffix-based, not an allowlist.** Any `*_test` database on the shared instance is truncatable
by one typo. Pinning the expected database name would be stricter.

## Known-inert config

`vitest.config.ts` carries both `fileParallelism: false` (not honored per-project in Vitest 3.2.4) and
`poolOptions.threads.singleThread` (dead — Vitest 3 defaults to the `forks` pool). Only
`poolOptions.forks.singleFork` does the work. Harmless, but misleading to read.

## Dev-database residue

Two fixture rows exist in the **development** database's `user` table, written by tests before Task 8
reclassified them:

- `test-user-kpi-verify` (2026-07-18, predates this branch)
- `test-user-sync-events` (2026-07-26, written during the harness build by a then-misclassified unit test)

Neither has dependent projects. Left in place pending the owner's decision.
