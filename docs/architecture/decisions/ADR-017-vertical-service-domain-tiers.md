# ADR-017: Vertical service domain tiers, enforced by ESLint

## Status

Accepted (2026-12-26), implemented and enforced via `eslint.config.mjs` and `server/services/__tests__/service-tier-coverage.test.ts`

## Context

- [ADR-009](./ADR-009-service-repository-layering.md) established the horizontal boundary (`adapters -> services -> repositories -> db`), eliminating raw Drizzle queries from adapters and services
- Inside `server/services/`, however, all ~50 domain directories and top-level modules were peers with no directional discipline. Foundation domains imported feature domains and composite domains freely:
  - Tier 0 foundation modules (`account`, `projects`, `spend`, `teams`) imported Tier 1 (`serp`, `analytics`, `ai-visibility`) and Tier 2 (`mcp`, `notifications`) modules — 24 reverse cross-tier import edges across 14 files
  - Small shared primitives (`isActiveAdminUser`, `reserveNotification`, `projectMailsAllowed`, `projectDomain`, `serpDepthOfAccount`, `getMeasurementQuota`, `forecastFromRows`, `gateOfSource`, `ownersWithAiVisibility`, `ALERT_MAX_POSITION`, `normalizeMeasureLinks`) lived inside higher-level feature or composite domains, pulling upward dependencies into core project, spend, and team paths
- Without a vertical dependency order inside `server/services/`, extracting a feature, reasoning about blast radius, or preventing cross-domain import cycles relied entirely on convention — the same failure mode ADR-009 replaced with lint enforcement

## Decision

Three vertical tiers inside `server/services/`. Dependencies point down or sideways within a tier, never upward.

```
Tier 2 (composites):  performance  search-performance  audit  website-check
                      page-comparison  measures  recommendations  share
                      exports  notifications  scheduling  search  mcp  admin
                                          |
                                          v
Tier 1 (sources):     gsc  bing  serp  sitemaps  crawl  cwv  pages
                      onpage-events  sync-events  analytics  backlinks
                      domain-metrics  research  ai-visibility  indexnow
                      groups  annotations  milestones
                                          |
                                          v
Tier 0 (foundation):  context.ts  errors.ts  token.ts  isolated-steps.ts
                      cache  events  observability  health  settings  auth
                      users  account  teams  projects  provider  dataforseo
                      rendering  spend
```

- **Tier 0 (`foundation`)** holds cross-cutting primitives, identity/access, account/team/project foundations, provider plumbing, rendering, and spend accounting. May **only** import Tier 0 services (plus repositories, infra, and `shared/`).
- **Tier 1 (`sources`)** holds single-source data domains and project-scoped data primitives (Search Console, Bing, SERP, Crawl, Analytics, Backlinks, Research, AI Visibility, Annotations, Groups, etc.). May import Tier 0 and Tier 1 services; **must not** import Tier 2 services.
- **Tier 2 (`composites`)** holds multi-domain aggregations, reporting, workflows, notifications, scheduling, MCP orchestration, and admin views. May import Tier 0, Tier 1, and Tier 2 services.
- **Shared primitives move down** to the lowest tier that needs them (or `shared/` for pure types/utilities), leaving compatibility re-exports in the original path where adapters or tests already import it.
- **Per ADR-009**, every tier retains the database and ORM bans (`#server/db`, `#server/db/schema.postgres`, `#server/db/schema/*`, `drizzle-orm`, and relative equivalents). Adapters also ban `#server/db/schema/*` and relative `../db/schema/*` in preparation for split schema modules.

Enforcement is three **non-overlapping** `no-restricted-imports` blocks in `eslint.config.mjs` (one per tier, each carrying both `SERVICE_DB_RESTRICTIONS` and its tier-specific domain bans — avoiding ESLint flat-config rule-replacement pitfalls where overlapping `no-restricted-imports` blocks silently overwrite earlier options). The separate `@typescript-eslint/no-restricted-imports` ban on `project-unsafe.repo.ts` remains untouched.

`server/services/__tests__/service-tier-coverage.test.ts` reads `server/services/` on disk and `SERVICE_TIERS` in `eslint.config.mjs` and fails the unit suite if any directory or top-level `.ts` file is unclassified, duplicated across tiers, or stale. Test files (`**/__tests__/**`, `*.test.ts`, `*.itest.ts`) remain exempt from the ESLint import bans, matching ADR-009.

**`eslint.config.mjs` is the executable version of this ADR.** Where the two disagree, the config is right.

## Consequences

### Accepted

- Foundation modules (`projects`, `spend`, `account`, `teams`, `auth`, `settings`, `events`) can no longer accumulate hidden dependencies on feature sources or composite workflows
- Data source domains (`serp`, `analytics`, `annotations`, `domain-metrics`, etc.) can no longer pull in composite orchestrators (`notifications`, `measures`, `mcp`, `performance`, etc.)
- Adding a new service domain forces an explicit tier choice in `eslint.config.mjs`, verified automatically by `service-tier-coverage.test.ts` and `npx eslint .`
- Pure primitives (`auth/admin-access.ts`, `events/notification-dedupe.ts`, `projects/mail-switch.ts`, `projects/domain.ts`, `spend/serp-depth.ts`, `spend/serp-forecast.ts`, `account/measurement-quota.ts`, `settings/ai-visibility-gate.ts`, `settings/analytics-gate.ts`, `serp/alert-rules.ts`) live where their dependencies actually belong

### Forfeited

- Calling a Tier 1 or Tier 2 helper opportunistically from a Tier 0 service without first extracting the shared primitive down to Tier 0 (or lifting the orchestration up to Tier 1/Tier 2, or passing a hook such as `beforeDelete` on `projects/delete.ts`)

### Mitigations

- Compatibility re-exports at the original module paths preserve existing adapter and test imports during and after the migration
- Tier 1 -> Tier 1 imports remain permitted where data sources legitimately share context (for example `serp <-> research`, `domain-metrics -> backlinks`, `bing -> gsc/groups`), avoiding premature fragmentation into dozens of micro-tiers
- Adapters and workers may compose across tiers when coordinating lifecycle hooks (for example `DELETE /api/projects/[cuid]` passing `disconnectAnalyticsForProjectDelete` into `deleteProjectForUser`'s `beforeDelete` hook after `project.delete` access is verified)

## Alternatives Considered

- **Convention without ESLint enforcement**: already tried informally and accumulated 24 reverse cross-tier edges. Rejected for the same reason as ADR-009
- **One catch-all `server/services/**/*.ts` DB block plus separate tier blocks under `no-restricted-imports`**: in ESLint flat config, a later block configuring the same rule name over overlapping files replaces the earlier block's options, which would silently drop the DB bans on tiered files. Rejected in favour of three non-overlapping tier blocks that each include `SERVICE_DB_RESTRICTIONS`
- **Forbidding Tier 1 -> Tier 1 imports too**: 53 existing cross-source edges (e.g. `bing -> gsc/groups`, `domain-metrics -> backlinks`, `research <-> serp`, `pages -> cwv`) represent real peer data relationships; banning them would require mass churn without proportionate architectural benefit. Deferred unless specific domains later warrant strict isolation
- **Moving `projects/delete.ts`, `projects/own-profiles.ts`, or `projects/google-business-name.ts` wholly to Tier 2**: basic CRUD (`setGoogleBusinessName`, `getOwnProfileUrls`, `setOwnProfiles`, `addOwnProfiles`, `removeOwnProfiles`, core project deletion) belongs in Tier 0 (`projects`); only the SERP-backed suggestion reads (`serp/google-business-name.ts`, `serp/own-profiles.ts`) moved to Tier 1, and analytics cleanup hooks into `projects/delete.ts` via `beforeDelete`

## Related

- [ADR-009](./ADR-009-service-repository-layering.md) — horizontal service/repository layering enforced by ESLint
- `../../../eslint.config.mjs` — executable tier definitions and `no-restricted-imports` rules
- `../../../server/services/__tests__/service-tier-coverage.test.ts` — exhaustiveness check for `SERVICE_TIERS`
- `../../../AGENTS.md` — short layering guide for contributors
