# ADR-009: Service and repository layering, enforced by ESLint

## Status

Accepted (2026-07-26), implemented and merged 2026-07-28 (`d207658`), enforcement extended 2026-07-30

## Context

- Business logic and Drizzle queries lived in adapters. Measured at design time: 47 of 132 files under `server/api/**` queried Drizzle inline, 11 of 14 MCP tool handlers did, and 15 files under `server/workers/**` did
- The same business rule was reimplemented per entry point, and the copies drifted. `rankheld_get_project_context` returned four hardcoded `null`s (`gscProperty`, `syncStatus`, `latestSyncAt`, `persistedContext`) while the UI rendered real values from the same tables — the type declared those fields optional-nullable, so the stub typechecked and 154 tests passed over it
- Ownership checks were per-call-site, so forgetting one was a data-leak bug rather than a compile error
- `server/utils/` was already a de-facto service layer (22 modules running Drizzle, several over 900 lines), but with no boundary contract, no naming convention and no enforcement, so adapters bypassed it freely

## Decision

Four layers under `server/`. Dependencies point one direction only.

```
adapters:   api/**   routes/**   emails/**   utils/**   workers/**
                          |
                          v
services:   services/<domain>/*.ts   (userId in, ownership enforced, domain objects out)
                          |
                          v
repos:      repositories/*.repo.ts   (Drizzle only; no auth, no business rules)
                          |
                          v
                       db/
```

- **Adapters** parse input, call one service, translate errors to their transport (HTTP status, MCP error, job retry). They may not import `#server/db`, `#server/db/schema.postgres`, or any repository
- **Services** own business rules and ownership. One module per use-case, grouped by domain — not one god-service per domain. They may not import `#server/db`, table objects, or `drizzle-orm`
- **Repositories** own persistence. One file per table, named `<entity>.repo.ts`. They may not import services (no cycles)
- **`asSystem(...)`** (`server/services/context.ts`) is the only way to act without a user. It is a branded type, so an unaudited caller cannot fabricate one — `grep -r "asSystem("` enumerates every system-context path in the codebase
- **`ServiceError`** (`server/services/errors.ts`) is the failure contract. Services throw it; adapters map it. Services do not import `h3` or throw HTTP errors
- **`findByCuidUnsafeNoOwnershipCheck`** lives alone in `server/repositories/project-unsafe.repo.ts` and is banned from every service except `server/services/projects/ownership.ts`. Its own module, because ESLint's `importNames` cannot restrict a single export through this codebase's `import * as xRepo` convention — a whole-module ban is both correct and precise

Enforcement is `no-restricted-imports` in `eslint.config.mjs`, at `error`, with no per-file allowlist. CI runs `npx eslint .` (`.github/workflows/test.yml`) — deliberately not `pnpm lint`, which auto-fixes and mutates the tree. Test files (`**/__tests__/**`, `*.test.ts`, `*.itest.ts`) are exempt: integration tests assert against the database by design.

**`eslint.config.mjs` is the executable version of this ADR.** Where the two disagree, the config is right.

## Consequences

### Accepted

- One implementation per business rule, consumed by REST, MCP and workers alike
- Ownership cannot be forgotten at a call site: a service that takes `userId` resolves the project through `requireOwnedProject` / `findOwnedProjectOrNull`, and the bypass is a lint error
- The boundary survives the refactor that created it. A rule that only warns is enforced by whoever happens to read the log
- More files: 38 repositories and 95 services where there were 22 utils modules
- Some indirection for genuinely trivial endpoints — a passthrough service for a one-table read looks like ceremony until the second caller appears

### Forfeited

- Ad-hoc queries from an endpoint. Adding a column to a response means touching a repository, a service and an adapter
- Drizzle's relational query builder at the service layer, which some code found convenient

### Mitigations

- Repositories accept an optional `executor` so a caller can pass a transaction handle through, rather than each repository opening its own transaction
- Services may not import `#server/db`, so a multi-table transaction that spans one domain is opened inside the repository that owns the write (see `createWithLinks` / `updateWithLinks` in `annotation.repo.ts`)

## Alternatives Considered

- **Convention without lint enforcement**: this is what `server/utils/` already was, and it decayed to 83 violation sites. Rejected — the enforcement *is* the decision
- **One service per domain**: god-objects, unrelated call sites coupled through a shared class. Rejected in favour of one module per use-case
- **A DI container**: services are plain functions with explicit arguments; there is nothing to inject. Rejected as unnecessary machinery
- **Restricting `project-unsafe`'s single export via `importNames`**: false-positived on every namespace import of `project.repo.ts`, because ESLint cannot tell which property a namespace import will dereference. Rejected in favour of a separate single-export module
- **Swapping the database, or supporting a second persistence engine**: explicit non-goal. The layering exists for one-rule-one-implementation, not for portability

## Related

- [../overview.md](../overview.md) — runtime topology and the 3-tier persistence model
- [../../superpowers/specs/2026-07-26-service-layer-design.md](../../superpowers/specs/2026-07-26-service-layer-design.md) — the full design argument and the five-sub-project programme, with its closing note
- [../../superpowers/notes/2026-07-26-layering-violations.md](../../superpowers/notes/2026-07-26-layering-violations.md) — the violation burndown (99 → 0) and the three blind spots that hid violations from the rule
- [ADR-004](./ADR-004-dedicated-workers-process.md) — workers are the third adapter kind
- `../../../AGENTS.md` — the short version, for anyone about to write code here
