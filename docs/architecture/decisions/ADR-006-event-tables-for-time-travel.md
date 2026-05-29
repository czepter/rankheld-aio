# ADR-006: Event hypertables for time-travel on observation streams

## Status

Accepted (2026-05-28)

## Context

- ADR-002 establishes bitemporal derivations (T2) for _computed_ state with time-travel
- But several _observed_ streams in v2 are current-state-only as initially designed:
  - `pages.statusCode`, `pages.redirectChain` overwrite on every status check — history erased
  - `sitemaps.fetchStatus`, `sitemaps.urlCount` overwrite on every fetch
  - Result: questions like "when did URL X start returning 404", "which URLs disappeared from this sitemap last month" become unanswerable
- GSC T1 raw also overwrites via INSERT ON CONFLICT, but adjustments are bounded to a ~3-day window and final numbers are what analysis cares about

## Decision

- Add three append-only event hypertables alongside the current-state tables:
  - `page_state_events` — one row per status check, columns include `statusCode`, `redirectChain` (JSONB), `finalUrl`, `errorMessage`, `capturedAt`
  - `sitemap_fetch_events` — one row per sitemap fetch, columns include `fetchStatus`, `urlCount`, `newUrls`, `removedUrls`, `errorMessage`, `capturedAt`
  - `sitemap_url_membership_events` — one row per URL entering or leaving a sitemap (`event ∈ {'added','removed'}`, `capturedAt`)
- All three are hypertables on `capturedAt`, compressed after 90 days
- **Dual-write pattern**: workers write the event row AND update the current-state row in the same transaction; current state remains the denormalized cache for fast latest-value reads
- GSC T1 history is deliberately not added — the 3-day adjustment window makes it low-value; cost-benefit unfavorable

## Consequences

### Accepted

- Full audit trail of page/sitemap observation history
- Killer SEO query: "URLs that disappeared from our sitemap in the last 30 days" becomes a one-line WHERE clause
- Storage overhead is small relative to GSC T1 (status checks fire ~monthly per page)

### Forfeited

- Dual-write coordination: both writes must succeed atomically
- A small per-write overhead (~one extra INSERT per status check)

### Mitigations

- Dual-write is wrapped in a single transaction in the worker code path; failure of either rolls back both
- Index pattern (project_id, page_id, captured_at DESC) keeps "latest event" lookups fast even before compression

## Alternatives Considered

- **Postgres triggers writing change-log tables**: More implicit, harder to test, fights against Drizzle's mental model. Rejected.
- **JSONB history column on `pages`**: Unbounded row growth, hard to query, no compression benefit. Rejected.
- **Skip entirely**: Loses audit capability that is genuinely useful for SEO analysis. Rejected.

## Related

- [ADR-002](./ADR-002-bitemporal-t2-over-caggs.md) — bitemporal pattern for computed derivations
- [../../superpowers/specs/2026-05-28-data-model-design.md](../../superpowers/specs/2026-05-28-data-model-design.md) — event hypertable schemas
