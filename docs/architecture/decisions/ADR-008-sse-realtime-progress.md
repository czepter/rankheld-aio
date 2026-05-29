# ADR-008: Server-Sent Events + Redis Pub/Sub for realtime sync progress

## Status

Accepted (2026-05-28)

## Context

- Long-running operations: 16-month GSC backfill (hours), page status check sweeps (thousands per project), Lighthouse runs (minutes per page × all-2xx-pages), T2 derivations
- Without realtime feedback, users see a static dashboard and wonder "did it hang?"
- Workers and the Nuxt API are separate processes (per ADR-004) — workers cannot directly push to clients connected to Nitro

## Decision

- Transport: Server-Sent Events (SSE) via Nitro's `eventStream()` helper. One endpoint: `/api/projects/{cuid}/events`
- Auth: Better Auth session cookie (works natively over `EventSource`)
- Worker→client bridge: Redis Pub/Sub
  - Channels: `events:project:{cuid}` (project-scoped), `events:user:{userId}` (cross-project notifications, future)
  - Workers `PUBLISH` events; Nitro `SUBSCRIBE`s per connected client and forwards to the SSE stream
- Reconnection state: Redis hash `project:{cuid}:sync-state` (HSET on every event). On SSE connect, server HGETALL and sends as `snapshot` event before subscribing to live channel
- Throttling: per-event-type rate limit of 1/sec per project via `SET event:throttle:{cuid}:{type} 1 NX PX 1000`. `completed`/`failed` events bypass throttle. Snapshot hash is updated unconditionally (so reconnects always see latest state even when published events are throttled)
- Heartbeat: `event: heartbeat` every 25s to keep proxies and load balancers from idling the connection

## Consequences

### Accepted

- Browsers handle reconnection natively (`EventSource` retries automatically)
- One additional Redis role (Pub/Sub) — reuses the existing Redis instance (see ADR-005)
- Throttling caps event volume at predictable rates (≤event-type-count/sec per project)

### Forfeited

- No client→server messaging on the same channel (SSE is one-way) — "cancel sync" etc. must use separate REST endpoints
- A brief client disconnect can miss intermediate events (mitigated by snapshot rehydration on reconnect)

### Mitigations

- Snapshot hash provides exact current state on reconnect — clients never end up in an unknown sync state
- Fallback polling: if no SSE event arrives in 30s, client polls `/api/projects/{cuid}/sync-state` every 5s
- TTL on snapshot hash (7 days) prevents indefinite memory growth

## Alternatives Considered

- **WebSocket**: Bidirectional; overkill for one-way progress streams; cookie auth on WS handshake is fiddly; manual reconnection logic. Rejected for v1.
- **Long polling**: High latency between updates; many more HTTP requests; no clean way to fan out to multiple workers. Rejected.
- **Postgres LISTEN/NOTIFY**: Fragile under high publish volume; not designed as a primary pub/sub layer. Rejected.

## Related

- [ADR-004](./ADR-004-dedicated-workers-process.md) — separate processes need a bridge
- [ADR-005](./ADR-005-redis-triple-role.md) — adds the Pub/Sub role to Redis
- [../../superpowers/specs/2026-05-28-realtime-events-design.md](../../superpowers/specs/2026-05-28-realtime-events-design.md) — full event taxonomy and protocol
