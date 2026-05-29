# ADR-002: Bitemporal T2 derivations over TimescaleDB Continuous Aggregates

## Status

Accepted (2026-05-28)

## Context

- v1 shipped bitemporal append-only derived-state tables (e.g., keyword_rank_volatilities, project_domain_rank_snapshots, keyword_analysis_snapshots) — supported queries like "what was the 28-day volatility for keyword X as of 2026-03-15"
- v2's PRD §4.8 says "Aggregationen werden zur Query-Time berechnet, nicht persistiert" — literally forfeits the time-travel capability
- TimescaleDB Continuous Aggregates (CAggs) hold _current_ bucket state only, not the history of computed values — CAggs are non-bitemporal
- Dashboard <2s p95 SLO at 100×10K scale cannot be met by query-time aggregation alone (v1 already proved this with derived tables)

## Decision

- Reconcile §4.8 as a prohibition on _matview-style overwriting rollups of raw data_ — NOT a prohibition on _append-only bitemporal derived state_
- T2 hypertables follow v1's pattern: each row carries both `validForDate` (validity time, the bucket the row describes) AND `calculatedAt` (transaction time, when this derivation was computed); unique constraint includes `calculatedAt` so re-derivation appends, never overwrites
- Initial T2 tables: `project_snapshots`, `query_snapshots`, `page_snapshots`, `query_volatilities`
- CAggs are NOT used for the bitemporal-required derivations; they may be used for ephemeral current-state rollups where time-travel is not required

## Consequences

### Accepted

- Time-travel queries work: `SELECT ... WHERE valid_for_date = X AND calculated_at <= Y ORDER BY calculated_at DESC LIMIT 1`
- Pre-derivation cost paid by workers post-sync, off the hot dashboard path
- Hypertable compression after 90 days keeps storage bounded

### Forfeited

- "Pure query-time" simplicity of §4.8 literal reading
- A single SQL-level source of truth (raw + derivations both exist as physical tables)

### Mitigations

- Derivations are explicit, named, and re-runnable from raw T1 data — no hidden state drift
- T3 Redis cache layer further absorbs read latency; T2 is only hit on cache miss

## Alternatives Considered

- **CAggs only**: Loses time-travel; PRD §4.8 literal reading. Rejected as architectural regression from v1.
- **Pure query-time aggregation**: v1 proved this misses the dashboard SLO at scale. Rejected.
- **Bitemporal-only (no T1 raw)**: Loses ability to re-derive from source. Rejected — both layers needed.

## Related

- [ADR-001](./ADR-001-timescaledb-not-clickhouse.md) — TimescaleDB choice that constrains derivation tooling
- [ADR-006](./ADR-006-event-tables-for-time-travel.md) — companion event-table pattern for non-derived observation streams
- [../overview.md](../overview.md) — 3-tier persistence model
- [../../superpowers/specs/2026-05-28-data-model-design.md](../../superpowers/specs/2026-05-28-data-model-design.md) — T2 table schemas
