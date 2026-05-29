# Caching design — rankheld-aio v2

Date: 2026-05-28  
Status: Accepted

## 1. Cache topology

Single Redis 7 instance (per ADR-005). Eviction policy: `allkeys-lru`. Maxmemory: ~2GB for 100 projects.

One shared `ioredis` client per process (singleton). Separate client for Pub/Sub (blocks the connection).

## 2. Key conventions

| Pattern                                       | Purpose                         | TTL     | Written by                           |
| --------------------------------------------- | ------------------------------- | ------- | ------------------------------------ |
| `project:{cuid}:overview`                     | KPI summary JSON                | 5 min   | `cache:warm` worker                  |
| `project:{cuid}:top-queries:{period}`         | Top-N queries (7d, 28d, 90d)    | 5 min   | `cache:warm` worker                  |
| `project:{cuid}:top-pages:{period}`           | Top-N pages (7d, 28d, 90d)      | 5 min   | `cache:warm` worker                  |
| `project:{cuid}:cwv-summary`                  | Latest CWV roll-up              | 60 min  | `cache:warm` worker                  |
| `project:{cuid}:sync-state`                   | Snapshot HASH for SSE reconnect | 7 days  | every worker via `progressPublisher` |
| `sync:gsc:{propertyId}:{level}:{start}:{end}` | GSC fetch idempotency           | 24h     | GSC workers                          |
| `sync:cwv:{pageCuid}`                         | CWV run idempotency             | 1h      | CWV workers                          |
| `gsc:rate-limit:global`                       | Token-bucket counter            | rolling | GSC client (Lua)                     |
| `gsc:rate-limit:{userId}`                     | Per-user soft cap               | rolling | GSC client (Lua)                     |
| `event:throttle:{cuid}:{type}`                | SSE event throttle              | 1 sec   | `progressPublisher`                  |

## 3. Read patterns served from cache

Dashboard endpoints use `cachedOrFetch` helper:

```ts
async function cachedOrFetch<T>(
  key: string,
  ttlSec: number,
  compute: () => Promise<T>,
): Promise<T> {
  const cached = await redis.get(key);
  if (cached) return JSON.parse(cached) as T;
  const fresh = await compute();
  await redis.set(key, JSON.stringify(fresh), "EX", ttlSec);
  return fresh;
}
```

Compute functions read from T2 (project_snapshots etc.) — fast because T2 is pre-derived.

## 4. Write-through warming (preferred path)

`cache:warm` worker enqueued by `t2:derive` completion:

```ts
async function cacheWarmJob({ projectId }) {
  const project = await db.query.projects.findFirst({
    where: eq(projects.id, projectId),
  });
  const overview = await computeOverview(project.id);
  const top7d = await computeTopQueries(project.id, "7d");
  // ... compute all variants

  await redis
    .pipeline()
    .set(
      `project:${project.cuid}:overview`,
      JSON.stringify(overview),
      "EX",
      300,
    )
    .set(
      `project:${project.cuid}:top-queries:7d`,
      JSON.stringify(top7d),
      "EX",
      300,
    )
    // ... etc
    .exec();

  await publishProgress({ type: "cache:warmed", projectCuid: project.cuid });
}
```

Warming makes cache always-fresh; TTL is the safety net.

## 5. Lazy fallback path

Endpoints use `cachedOrFetch` so cache miss falls through to T2 read. Also the cold-start path (first request after deploy).

## 6. Manual invalidation

Triggered by:

- Project rename → `DEL project:{cuid}:*` (pattern delete)
- Project delete → same + queue removal of `sync:*` keys
- "Re-sync now" button → `DEL sync:gsc:{propertyId}:*` (clears idempotency markers)

Pattern DEL uses Lua + SCAN (avoid blocking):

```lua
local cursor = '0'
local pattern = ARGV[1]
local count = 0
repeat
  local result = redis.call('SCAN', cursor, 'MATCH', pattern, 'COUNT', 100)
  cursor = result[1]
  for _, key in ipairs(result[2]) do
    redis.call('DEL', key)
    count = count + 1
  end
until cursor == '0'
return count
```

## 7. Idempotency keyspace

Pattern: SET with NX flag and TTL.

```ts
const acquired = await redis.set(idempotencyKey, "1", "NX", "PX", ttlMs);
if (!acquired) return { skipped: true };
// ... do work
```

Critical for BullMQ retries: second run sees the marker and exits as no-op.

## 8. Failure modes

| Failure               | Effect                                                                          | Recovery                                           |
| --------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------- |
| Redis down            | All reads fall through to T2 (~10× slower but correct); writes silently dropped | Reconnect when Redis returns; warm worker re-fires |
| Redis OOM             | LRU evicts oldest cache entries; idempotency markers retain TTL                 | Increase maxmemory or reduce TTLs                  |
| Cache key staleness   | TTL fallback: read returns slightly old data, re-reads on next miss             | Monitor warm worker failures                       |
| Wrong key invalidated | At worst: one cache miss, T2 fallback (correct)                                 | No corruption — cache is derived state             |

## 9. Observability

Targets:

- Cache hit ratio: >90% steady-state
- Per-project warm latency p95: <500ms
- Pattern DEL count tracked per invalidation event

## 10. Open questions

None.

## Related

- [ADR-005](../../architecture/decisions/ADR-005-redis-triple-role.md)
- [Data model spec](./2026-05-28-data-model-design.md)
- [Realtime events spec](./2026-05-28-realtime-events-design.md)
