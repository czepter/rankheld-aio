@/Users/christian/.codex/RTK.md

# Workspace Rules

- Do not start temporary dev servers, Docker containers, or other app/runtime instances.
- Exception: Codex may start and stop the Superpowers Visual Companion server when the user asks to use the visual companion.
- Exception: a `/factory` job may start and stop the app and the containers it
  needs, under these conditions:
  - Only from the job's own build worktree, through the job's SERVE and STOP
    commands.
  - Only on the job's own port block, `15000 + 100·n` to `+99`, where `n` is the
    job number.
  - The job runs STOP when it ends, including when it stops early.
  - It never stops or reconfigures the user's own dev stack.
  - The app it serves uses a database of its own: a container in the job's port
    block, or a database whose name ends in `_test`. It never uses
    `DATABASE_URL`. The Database Rules below still apply in full.
- Otherwise the user starts dev servers and Docker containers.
- Verify only against services that are already running, or ask the user explicitly before starting anything.

# Database Rules

These exist because an agent-run diagnostic deleted every project row from the
development database on 2026-07-27. There was no backup, no WAL archiving and no
volume snapshot, so the data was gone permanently.

- **Never connect to `DATABASE_URL`.** It points at the real development
  database. For read-only inspection use `AGENT_DATABASE_URL` (role
  `rankheld_agent_ro`), which the server itself restricts to SELECT — `DELETE`
  and `TRUNCATE` are refused by Postgres, not by convention. Recreate the role
  with `pnpm db:agent-role`.
- **Tests use `TEST_DATABASE_URL` only** (`rankheld_aio_test`). The harness
  refuses any database whose name does not end in `_test`.
- **Never write an ad-hoc script that assigns `process.env.DATABASE_URL` and
  then imports `#server/db`.** ESM imports are hoisted above the assignment, so
  the pool is already open against the ORIGINAL url by the time it runs. That is
  exactly how the deletion happened, and it is why
  `server/test/setup-integration.ts` performs its rewrite in a Vitest
  `setupFile` rather than in a `beforeAll`.
- **Run `pnpm db:dump` before any session that lets automation near the
  database.** Restoring requires the TimescaleDB pre/post calls — see the header
  of `scripts/db-dump.mjs`.
- Destructive SQL (`DELETE`, `TRUNCATE`, `DROP`) against a non-test database is
  never part of a diagnostic. If a task appears to need it, stop and ask.

# Layering Rules

`server/` has four layers and dependencies point one way:

```
adapters (api/ routes/ emails/ utils/ workers/) -> services/ -> repositories/ -> db/
```

These are lint errors, not style preferences — `npx eslint .` fails the build,
so a violation cannot merge. The rules are in `eslint.config.mjs`, which is the
authoritative version; the rationale is in
`docs/architecture/decisions/ADR-009-service-repository-layering.md`.

- **Need data in an adapter? Call a service.** Adapters may not import
  `#server/db`, `#server/db/schema.postgres`, or any repository. An adapter
  parses input, calls one service, and translates errors to its transport.
- **Need a query in a service? Add it to the repository.** Services may not
  import `#server/db`, table objects, or `drizzle-orm`. If you find yourself
  wanting a ``sql`...` `` template in a service, the fragment belongs in the repository that
  owns the table.
- **Repositories may not import services.** One file per table,
  `<entity>.repo.ts`, Drizzle only — no auth checks, no business rules.
- **Project access goes through `requireProjectAccess(actor, cuid, capability)`
  / `findProjectAccessOrNull`** (`server/services/projects/access.ts`). Name the
  capability: `project.read`, `project.write`, `project.spend`,
  `google.connect`, `members.manage`, `project.delete`. What each role may do is
  one table in `shared/utils/project-capabilities.ts`; membership is read on
  every call, never cached. A new route or MCP tool needs an entry in the
  capability registry or the build fails. The unscoped lookup lives in
  `project-unsafe.repo.ts` and is banned everywhere else; do not reach for it.
  To act without a user, use `asSystem(...)` from `server/services/context.ts` —
  it is a branded type precisely so every system-context path is greppable.
- **Services throw `ServiceError`** (`server/services/errors.ts`), not h3 HTTP
  errors. Mapping to a status code is the adapter's job.
- **Adding a new directory under `server/`?** If it is an adapter, add it to the
  adapter block's `files` list in `eslint.config.mjs`. There is no catch-all
  glob, so a new root is unenforced until someone lists it.
- **Vertical service tiers inside `server/services/` (ADR-017):** domains are
  grouped into **Tier 0 (`foundation`)**, **Tier 1 (`sources`)**, and
  **Tier 2 (`composites`)** in `eslint.config.mjs`. Dependencies point down or
  within a tier, never up (Tier 0 may only import Tier 0; Tier 1 must not
  import Tier 2). Every new directory or top-level `.ts` file under
  `server/services/` must be classified in `SERVICE_TIERS` in
  `eslint.config.mjs` — `server/services/__tests__/service-tier-coverage.test.ts`
  fails otherwise. See `docs/architecture/decisions/ADR-017-vertical-service-domain-tiers.md`.

Tests are exempt from all of the above (`**/__tests__/**`, `*.test.ts`,
`*.itest.ts`) — integration tests assert against the database directly.

## PRs, Commits und Release-Notes

In PRs, Commits und Release-Notes steht nur, was sich am Code ändert und warum. Keine Schritte oder Fragen an Personen, keine Aufgaben, keine Backup-, Merge- oder Deploy-Anleitungen, keine offenen Tests. Das gehört in die Abschlussantwort des Threads.
