# Realtime events design — rankheld-aio v2

Date: 2026-05-28  
Status: Accepted

## 1. Goal and non-goals

**In scope:** Show live progress for long-running operations (GSC backfills, page discovery, page status checks, Lighthouse runs, T2 derivations, cache warming).

**Not in scope:** General-purpose pub/sub system; durable event log (events are ephemeral state hints); client-to-server messaging.

## 2. Transport choice

Per ADR-008: Server-Sent Events (SSE) via Nitro `eventStream()` helper. WebSocket rejected (one-way data flow, `EventSource` reconnection + cookie auth simpler).

## 3. Topology

Workers `PUBLISH` to `events:project:{cuid}` → Nitro `SUBSCRIBE` per connected client → forward as SSE → browser `EventSource` consumes.

Redis hash `project:{cuid}:sync-state` holds snapshot (HSET on every event). On SSE connect, server HGETALL and sends as `snapshot` event before subscribing to live channel.

## 4. Event taxonomy

TypeScript discriminated union in `shared/types/events.ts`:

```ts
export type ProjectEvent =
  | { type: 'snapshot'; activeJobs: ActiveJobState[] }
  | { type: 'heartbeat' }
  | { type: 'gsc:backfill:started'; propertyCuid: string; level: GscLevel; dateRange: [string, string] }
  | { type: 'gsc:backfill:progress'; propertyCuid: string; level: GscLevel; completedDates: number; totalDates: number; rowsWritten: number }
  | { type: 'gsc:backfill:completed'; propertyCuid: string; level: GscLevel; totalRows: number; durationMs: number }
  | { type: 'gsc:backfill:failed'; propertyCuid: string; level: GscLevel; error: string }
  | { type: 'gsc:incremental:started' | 'gsc:incremental:completed' | 'gsc:incremental:failed'; ... }
  | { type: 'page:discovery:found'; source: 'gsc' | 'sitemap'; newCount: number; totalCount: number }
  | { type: 'page:status-check:progress'; completed: number; total: number }
  | { type: 'cwv:run:started'; pageCuid: string; device: 'mobile' | 'desktop' }
  | { type: 'cwv:run:completed'; pageCuid: string; device: 'mobile' | 'desktop'; scores: { perf: number; a11y: number; bp: number; seo: number } }
  | { type: 'cwv:run:failed'; pageCuid: string; device: 'mobile' | 'desktop'; error: string }
  | { type: 't2:derivation:completed'; affectedDates: string[] }
  | { type: 'cache:warmed' }
  | { type: 'rendering-detect:completed'; detectedMode: 'static' | 'dynamic' | 'auto' }
```

Consumers tolerate unknown `type` values (forward-compat).

## 5. Throttling

Per-event-type rate limit: ≤1/sec per project. Implementation:

```ts
async function publishProgress(projectCuid: string, event: ProjectEvent) {
  const throttleKey = `event:throttle:${projectCuid}:${event.type}`;

  // Always update snapshot hash (unconditional)
  await redis.hset(
    `project:${projectCuid}:sync-state`,
    event.type,
    JSON.stringify(event),
  );
  await redis.expire(`project:${projectCuid}:sync-state`, 7 * 24 * 3600);

  // Publish only if not throttled, OR if terminal event
  const isTerminal =
    event.type.endsWith(":completed") || event.type.endsWith(":failed");

  if (isTerminal) {
    await redis.publish(`events:project:${projectCuid}`, JSON.stringify(event));
    return;
  }

  const acquired = await redis.set(throttleKey, "1", "NX", "PX", 1000);
  if (acquired) {
    await redis.publish(`events:project:${projectCuid}`, JSON.stringify(event));
  }
}
```

Terminal events always publish. Progress events throttle to 1/sec; snapshot always updates.

## 6. Snapshot hash

`project:{cuid}:sync-state` is a Redis HASH keyed by event type.

On SSE connect:

```ts
const hashEntries = await redis.hgetall(`project:${cuid}:sync-state`);
const activeJobs = [];
for (const [type, json] of Object.entries(hashEntries)) {
  if (isInProgress(type)) activeJobs.push({ type, ...JSON.parse(json) });
}
send({ type: "snapshot", activeJobs });
```

TTL: 7 days (far longer than any sync).

## 7. SSE endpoint

Route: `server/api/projects/[cuid]/events.get.ts`

```ts
export default defineEventHandler(async (event) => {
  const { cuid } = getRouterParams(event);
  const session = await getSession(event);
  if (!session) throw createError({ statusCode: 401 });
  await assertProjectAccess(session.user.id, cuid);

  const eventStream = createEventStream(event);

  // Send snapshot
  const snapshot = await buildSnapshot(cuid);
  await eventStream.push({ data: JSON.stringify(snapshot) });

  // Subscribe to live events
  const subClient = redis.duplicate();
  await subClient.subscribe(`events:project:${cuid}`);
  subClient.on("message", async (_channel, message) => {
    await eventStream.push({ data: message });
  });

  // Heartbeat every 25s
  const heartbeat = setInterval(async () => {
    await eventStream.push({ event: "heartbeat", data: "{}" });
  }, 25000);

  eventStream.onClosed(async () => {
    clearInterval(heartbeat);
    await subClient.unsubscribe();
    await subClient.quit();
  });

  return eventStream.send();
});
```

Headers: `Content-Type: text/event-stream`, `Cache-Control: no-cache`, `Connection: keep-alive`, `X-Accel-Buffering: no`.

## 8. Client composable

File: `app/composables/useProjectEvents.ts`

```ts
export const useProjectEvents = (projectCuid: MaybeRef<string>) => {
  const events = ref<ProjectEvent[]>([]);
  const activeJobs = ref<ActiveJobState[]>([]);
  let es: EventSource | null = null;

  const open = (cuid: string) => {
    es?.close();
    es = new EventSource(`/api/projects/${cuid}/events`);
    es.onmessage = (msg) => {
      const event = JSON.parse(msg.data) as ProjectEvent;
      if (event.type === "snapshot") {
        activeJobs.value = event.activeJobs;
        return;
      }
      events.value.push(event);
      updateActiveJobs(activeJobs, event);
    };
  };

  watchEffect(() => open(unref(projectCuid)));
  onScopeDispose(() => es?.close());

  return { events: readonly(events), activeJobs: readonly(activeJobs) };
};
```

Dashboard consumes `activeJobs` and renders live progress banner.

## 9. Failure modes

| Failure                       | Effect                                                     | Recovery                                                                       |
| ----------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Redis Pub/Sub down            | Workers still write snapshot; SSE clients miss live events | Client polls `/api/projects/{cuid}/sync-state` every 5s if no SSE event in 30s |
| Nitro restart                 | Browser auto-reconnects via `EventSource`                  | Snapshot rehydrates state                                                      |
| Worker crash mid-job          | Last event may not have completion status                  | Snapshot shows in-progress; `sync_jobs` table is durable truth                 |
| Client disconnect (long sync) | No events received during disconnect                       | Reconnect → snapshot shows current progress                                    |

Snapshot is the recovery key: always up to date even when Pub/Sub events lost.

## 10. Cross-cutting integration

Every long-running worker wraps work with `progressPublisher`. Helper module: `server/workers/lib/progress-publisher.ts`:

```ts
export class ProgressPublisher {
  constructor(
    private readonly redis: Redis,
    private readonly projectCuid: string,
  ) {}

  async emit(event: ProjectEvent) {
    // throttle + snapshot logic from §5
  }

  async withProgress<T>(
    start: ProjectEvent,
    end: (result: T) => ProjectEvent,
    fn: () => Promise<T>,
  ): Promise<T> {
    await this.emit(start);
    try {
      const result = await fn();
      await this.emit(end(result));
      return result;
    } catch (err) {
      await this.emit({ type: failedType(start.type), error: String(err) });
      throw err;
    }
  }
}
```

Workers call `progressPublisher.emit(...)` at meaningful checkpoints.

## 11. Tests

Unit (Vitest):

- Throttle logic: progress throttled, terminal always pass through
- Snapshot serialization round-trip
- Event schema validation
- ProgressPublisher.withProgress: start/end emitted around success; failed on throw

Integration:

- Worker publishes → SSE client receives within 100ms
- Throttle prevents flood: 10 progress events in 1s → exactly 1 received
- Snapshot rehydrates on reconnect
- Heartbeat keeps connection alive across 60s+ with no other events

## 12. Observability

Planned metrics (P5):

- `sse_connections_active` — count of currently-connected clients
- `events_published_total{type}` — counter per event type
- `events_dropped_throttled_total{type}` — counter of throttled events
- `sse_reconnect_total` — counter of reconnects

## 13. Open questions

None.

## Related

- [ADR-008](../../architecture/decisions/ADR-008-sse-realtime-progress.md)
- [ADR-005](../../architecture/decisions/ADR-005-redis-triple-role.md)
- [GSC sync spec](./2026-05-28-gsc-sync-design.md)
- [CWV & Browserless spec](./2026-05-28-cwv-browserless-design.md)
