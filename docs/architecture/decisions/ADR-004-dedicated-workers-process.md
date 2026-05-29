# ADR-004: Dedicated workers process, separate from Nuxt API server

## Status

Accepted (2026-05-28)

## Context

- Nuxt 4 monorepo would naturally run BullMQ workers inside the Nitro API process (boot via plugin or hook)
- Long-running jobs in this project: 16-month GSC backfill (hours per project, 7 levels), Lighthouse runs (30–60s each), page status checks (thousands per project)
- Lighthouse and backfill jobs holding worker slots would compete with API request latency on the same node
- API restarts (deploys, config changes) would kill in-flight jobs mid-execution

## Decision

- Dedicated workers Node process, separate from the Nuxt app server
- Same codebase, same Drizzle schema, same types — only the entry point differs
- Workers entry: `server/workers/index.ts` boots BullMQ queue runners
- Docker-compose service `workers` runs the same image as `app` with a different CMD
- Dev: both run via `tsx watch` against the same source tree
- Initial concurrency: one workers container with all queue processors; future split per job type when needed

## Consequences

### Accepted

- Independent scaling: heavy backfill periods scale workers without touching API replicas
- Deployment safety: API restart does not kill in-flight workers
- Memory profile separated (workers can be larger; API can be leaner)
- Two docker services instead of one

### Forfeited

- Slightly more complex local dev (two processes to watch)
- Slightly more complex deployment manifest

### Mitigations

- Shared codebase keeps types and schema authoritative across both processes
- Single image + different CMD avoids drift between app and worker dependencies

## Alternatives Considered

- **Workers inside Nitro process**: API latency contention, deploy-kills-jobs. Rejected.
- **Separate codebase for workers**: Type drift, duplicate schema, painful PR scope. Rejected.
- **Per-job-type worker containers**: Premature optimization; one container is fine until queue depth justifies the split. Deferred.

## Related

- [../overview.md](../overview.md) — runtime topology
- [../rollout.md](../rollout.md) — workers ship in P1
- [../../superpowers/specs/2026-05-28-gsc-sync-design.md](../../superpowers/specs/2026-05-28-gsc-sync-design.md) — workers run all GSC backfill/incremental jobs
- [../../superpowers/specs/2026-05-28-cwv-browserless-design.md](../../superpowers/specs/2026-05-28-cwv-browserless-design.md) — workers run all CWV jobs
