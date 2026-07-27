@/Users/christian/.codex/RTK.md

# Workspace Rules

- Do not start temporary dev servers, Docker containers, or other app/runtime instances.
- Exception: Codex may start and stop the Superpowers Visual Companion server when the user asks to use the visual companion.
- The user starts dev servers and Docker containers.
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
