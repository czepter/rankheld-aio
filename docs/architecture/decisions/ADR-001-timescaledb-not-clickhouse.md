# ADR-001: TimescaleDB, not ClickHouse

## Status

Accepted (2026-05-28)

## Context

- v1 (rankheld-minimal, AdonisJS) used Postgres alone for time-series rank/GSC data
- Hit a perf ceiling at the target scale (100 accounts × 10K keywords × 16 months of history)
- Team designed a ClickHouse adoption roadmap: 6–8 weeks, projected 5–20× scan speedup, 11.6M rows/year per dimension
- Roadmap was never shipped — team pivoted to Nuxt rewrite (rankheld-aio) first
- Small team; operating two database stacks is costly

## Decision

- Adopt TimescaleDB via the `timescale/timescaledb:latest-pg16` docker image (drop-in Postgres extension)
- All time-series tables become hypertables: 7 GSC raw level tables, cwv_runs, page_state_events, sitemap_fetch_events, sitemap_url_membership_events, T2 bitemporal derived tables
- Compression policies after 30–90 days depending on access pattern
- ClickHouse remains documented as an escape hatch if Timescale hits its own ceiling at >100M rows/level

## Consequences

### Accepted

- 10–20× scan speedup over plain Postgres for time-range queries (less than ClickHouse's projected 20× but sufficient)
- 10–20× space reduction via columnar compression after compress_after policy fires
- One database stack: Drizzle ORM, same migrations, same Node driver, same operator skill set

### Forfeited

- ClickHouse's full columnar speed for very large cross-tenant aggregations
- The "dedicated analytical DB" architecture split that lets OLTP and OLAP scale independently

### Mitigations

- T2 bitemporal pre-derivations land hot aggregates in Postgres ahead of read time (see ADR-002)
- T3 Redis cache absorbs dashboard read latency (see ADR-005)
- ClickHouse escape hatch documented in the rollout doc — invoked only if observed scan times exceed SLOs at production scale

## Alternatives Considered

- **Plain Postgres**: v1 proved this hits a ceiling at the target scale. Rejected.
- **ClickHouse**: 6–8 weeks of migration work, second stack to operate, Drizzle ORM has no first-class support. Rejected for v1; remains an escape hatch.
- **DuckDB**: Embedded analytical engine, not suited for multi-tenant OLTP+OLAP at this scale. Rejected.

## Related

- [ADR-002](./ADR-002-bitemporal-t2-over-caggs.md) — bitemporal derivation pattern that compensates for Timescale's lack of ClickHouse-tier scan speed
- [../overview.md](../overview.md) — 3-tier persistence model
- [../../superpowers/specs/2026-05-28-data-model-design.md](../../superpowers/specs/2026-05-28-data-model-design.md) — table list
