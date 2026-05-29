# ADR-005: Redis serves four roles (queue, cache, idempotency, pub/sub)

## Status

Accepted (2026-05-28). Originally framed as triple role (queue + cache + idempotency); expanded with ADR-008 to add Pub/Sub channels for realtime progress.

## Context

- The architecture needs: a durable job queue (BullMQ), a hot-path read cache for dashboards, idempotency keys for in-flight syncs, and (per ADR-008) Pub/Sub channels for worker→client realtime progress
- All four needs map cleanly onto Redis data types and pub/sub primitives
- Adding multiple cache/queue/pubsub services would multiply infrastructure complexity and ops surface

## Decision

- Single Redis 7 instance (redis:7-alpine in docker-compose) serves all four roles
- Keyspace conventions:
  - BullMQ queues: `bull:{queueName}:*` (BullMQ-managed)
  - Cache: `project:{cuid}:overview`, `project:{cuid}:top-queries:{period}`, `project:{cuid}:top-pages:{period}`, `project:{cuid}:cwv-summary`
  - Idempotency: `sync:gsc:{projectGscPropertyId}:{level}:{startDate}:{endDate}`, `sync:cwv:{pageCuid}`
  - Rate limits: `gsc:rate-limit:global`, `gsc:rate-limit:{userId}`
  - Pub/Sub channels: `events:project:{cuid}`, `events:user:{userId}`
  - Snapshot hashes: `project:{cuid}:sync-state`
- Eviction policy recommended: `allkeys-lru` (cache entries can be evicted under memory pressure; queue/idempotency keys are written with explicit TTLs)

## Consequences

### Accepted

- One infrastructure dependency for all hot-path concerns
- Cache and queue share a single network round-trip lookup pool

### Forfeited

- Cannot independently scale cache vs. queue capacity
- A Redis OOM affects all four roles simultaneously

### Mitigations

- Cache is treated as best-effort (TTL fallback to T2 reads if Redis is down)
- Queue persistence enabled via BullMQ's `removeOnComplete` policies + `sync_jobs` durable state-machine table
- Snapshot hashes have 7-day TTL so they cannot accumulate indefinitely
- Production sizing: ~2GB Redis instance suffices for 100 projects with all roles

## Alternatives Considered

- **Separate Redis instances per role**: Operational complexity for marginal isolation benefit. Rejected.
- **In-process LRU cache + Postgres-only queue**: Loses cross-worker cache coherence; LISTEN/NOTIFY is fragile for high-throughput pub/sub. Rejected.

## Related

- [ADR-008](./ADR-008-sse-realtime-progress.md) — adds the Pub/Sub role
- [../../superpowers/specs/2026-05-28-caching-design.md](../../superpowers/specs/2026-05-28-caching-design.md) — cache topology and TTLs
- [../../superpowers/specs/2026-05-28-realtime-events-design.md](../../superpowers/specs/2026-05-28-realtime-events-design.md) — Pub/Sub usage
