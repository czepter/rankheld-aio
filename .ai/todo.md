# Operability hardening — phases 1 & 2 of the architecture review

Branch: `feat/operability-hardening` (off `chore/service-layer-cleanup`, so ADR-009's
stricter lint rules are present while the work happens).

## Scope

In: findings 1, 2, 3, 6, 7, 8 from the 2026-07-30 architecture review — the
operability core plus dependency automation. These are the items with a runtime
failure mode and no design decision to make.

Out, deliberately (each needs a decision, not just execution):

- **4 — zod at the service boundary.** 103 handlers; changes every request contract
  and every characterization snapshot. Own PR, own plan.
- **5 — schema drift detection.** Depends on whether the drizzle snapshot chain gets
  repaired or abandoned. Needs a call first.
- **9 — coverage + e2e.** Cheap to add, but picking a threshold is a policy question.
- **10 — split `server/utils`.** Follow-on to ADR-009; should be its own ADR.
- **11 — OAuth endpoint rate limiting.** Needs a real traffic number to tune against,
  not a guessed one.

## Why waves, not one fan-out

These findings are not independent — three of them converge on the same files.
`getRedis()` (2) changes `server/workers/queues.ts`, which is also where
`defaultJobOptions` (3) lands; the env schema (6) owns the `REDIS_URL` default that
(2) removes; the health endpoint (7) consumes `getRedis()`; and the logger (1) rewrites
the 202 `console.*` sites inside processors that (3) also touches. Running them
concurrently means merge conflicts, so they run in dependency order with only genuinely
disjoint work in parallel.

## Wave A — foundation (parallel: disjoint files)

- [ ] **A1 — env validation + Redis singleton** (findings 6, 2)
  - `server/infra/env.ts`: one zod schema, parsed once, throws at boot on missing vars
  - `server/infra/redis.ts`: lazy `getRedis()`, replaces 9 module-scope `new Redis(...)`
  - Removes the `|| "redis://localhost:6379"` fallbacks that mask misconfiguration
  - Nitro plugin + workers entry both validate on start
- [ ] **A2 — dependency & security automation** (finding 8)
  - Renovate config, grouped, auto-merge patch/minor for devDeps
  - `pnpm audit --audit-level=high` step in `test.yml`
  - Touches `.github/**` only — cannot conflict with A1

## Wave B — after A1 (parallel: disjoint files)

- [ ] **B1 — BullMQ job durability** (finding 3)
  - `defaultJobOptions` on all 16 queues: attempts, backoff, `removeOnComplete`,
    **`removeOnFail`** (currently never set anywhere — failed jobs leak in Redis)
  - Delete the ~40 duplicated per-`add()` option objects; keep genuine overrides
  - Reconcile the drifted values (attempts 2 vs 3, delay 2000 vs 5000)
- [ ] **B2 — health endpoints** (finding 7)
  - `GET /api/health`: DB ping, Redis ping, migration version
  - Worker liveness key in Redis, refreshed on a timer
  - `healthcheck:` blocks for app + workers in `docker-compose.prod.yml` / `.coolify.yml`

## Wave C — after B (touches the most files, so it goes last)

- [ ] **C1 — structured logging + error tracking** (finding 1)
  - pino, with a correlation id per request (h3) and per job (`job.id`)
  - Replace 265 `console.*` calls, 202 of them in workers
  - GlitchTip/Sentry SDK wired to an env var, no-op when unset (self-host preference)

## Constraints for every agent

- `AGENTS.md` is binding: never touch `DATABASE_URL`, never start containers or dev
  servers, tests use `TEST_DATABASE_URL` only
- ADR-009 layering holds — new infra goes in `server/infra/`, and if that directory
  should be lint-classified, say so rather than editing `eslint.config.mjs` ad hoc
- Verify with `npx eslint .`, `npx tsc --noEmit`, `pnpm test:unit` before reporting done
- Do not commit — the orchestrator commits per wave

## Review

All three waves landed. Every checkbox above is done.

| Commit    | Wave | Findings                                             |
| --------- | ---- | ---------------------------------------------------- |
| `234861b` | A    | 2 (Redis lazy), 6 (env schema), 8 (Renovate + audit) |
| `619e465` | B    | 3 (job durability), 7 (health endpoints)             |
| `9ee97cc` | C    | 1 (pino + Sentry/GlitchTip)                          |

Final gates: eslint clean, tsc 0, **1016 unit** (from 970), **722 integration**
across 17 batches, worker bundle builds.

### What the agents found that the review had missed

- **13 modules opened Redis at import, not 9.** The audit grep missed
  `gsc-freshness-probe.ts`, `rendering-detect.ts`, `gsc-auth-expired-notification.ts`
  and `rate-limiter.ts`.
- **A lazy connection was not sufficient for `queues.ts`.** BullMQ's `Queue`
  constructor calls `waitUntilReady()`, so a module-scope `new Queue(...)` dials
  Redis however the connection is obtained. The queue map had to become a lazy
  factory behind a Proxy — including the enumeration traps, because
  `admin_list_queues` does `Object.entries(queues)`.
- **`docker-compose.ci.yml`'s worker had no `BETTER_AUTH_URL`**, so its emails and
  DataForSEO postback URLs silently pointed at `localhost:9999`. Exactly the bug
  class finding 6 predicted, found by writing the schema.
- **Coolify's app healthcheck hit `/`**, which renders from the static bundle and
  answers 200 with the database down — finding 7 was already live in production.
- **`metrics.ts` contained a hand-rolled pino** that emitted every line through
  `console.log` regardless of the level argument, with no redaction.
- **`t2-derive.ts` enqueued cacheWarm with no options at all**, so that fan-out
  silently had no retry — the "author assumed retries" case finding 3 predicted.

### Deferred, unchanged from the scope section above

4 (zod at the service boundary), 5 (schema drift detection), 9 (coverage + e2e),
10 (split `server/utils`), 11 (OAuth rate limiting). Each needs a decision first.

### Known follow-up

`BROWSERLESS_URL` in the local `.env` is a bare hostname with no scheme.
`createBrowserlessRequest()` does `new URL(...)` on it, so it throws today for
anything that actually calls Browserless. The env schema deliberately accepts a
plain string there rather than turning an existing bug into a boot failure.
