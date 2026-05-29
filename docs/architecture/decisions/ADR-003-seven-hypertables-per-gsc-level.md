# ADR-003: Seven dedicated hypertables for the GSC detail levels

## Status

Accepted (2026-05-28)

## Context

- Google Search Console Search Analytics API returns metrics broken down by an arbitrary set of dimensions: `date`, `query`, `page`, `country`
- Seven distinct detail-level combinations are required: property×date, +query, +page, +query+page, +country, +query+country, +page+country
- Crucial API quirk: totals do not roll up across levels — GSC anonymizes low-volume queries and clusters them differently per detail level. Summing rows from (date, query, page) does NOT equal the row totals from (date, query). Each level must be fetched and stored independently.

## Decision

- Seven dedicated TimescaleDB hypertables, one per detail level:
  - `gsc_daily` — property×date
  - `gsc_daily_query` — +query
  - `gsc_daily_page` — +page (FK to `pages`, with denormalized `page_url` for resilience)
  - `gsc_daily_query_page` — +query+page (heaviest level)
  - `gsc_daily_country` — +country
  - `gsc_daily_query_country` — +query+country
  - `gsc_daily_page_country` — +page+country
- All share: `project_gsc_property_id`, `date`, `clicks`, `impressions`, `ctr`, `position`, `fetched_at`
- Hypertable on `date` with 7-day chunks
- Compression: `compress_segmentby = 'project_gsc_property_id'`, after 30 days
- Unique constraint per table on `(project_gsc_property_id, date, ...dim columns)` — upsert on conflict (T1 is raw facts; bitemporal history lives in T2)

## Consequences

### Accepted

- Lean per-table schemas; smaller indexes; faster scans for specific levels
- Independent compression and retention policies per level (the heaviest level can compress earlier)
- Direct mapping from GSC API responses (one dim combo → one table)

### Forfeited

- Seven table migrations to coordinate
- Cross-level analysis queries must UNION ALL or JOIN

### Mitigations

- Schema pattern is consistent across all 7 — generated via a shared Drizzle helper
- Drizzle migration generation per table is mechanical, not error-prone
- Most queries target a single level anyway (dashboard top-queries → `gsc_daily_query`)

## Alternatives Considered

- **Single wide fact table with `level` discriminator**: Wider rows, larger indexes, every query must filter by `level` (easy to forget). Rejected.
- **3 hypertables grouped by dimensionality**: Compromise that adds a `dim` column inside the 1dim and 2dim tables; less intuitive queries. Rejected.

## Related

- [ADR-001](./ADR-001-timescaledb-not-clickhouse.md) — TimescaleDB choice
- [../../superpowers/specs/2026-05-28-data-model-design.md](../../superpowers/specs/2026-05-28-data-model-design.md) — full schemas
- [../../superpowers/specs/2026-05-28-gsc-sync-design.md](../../superpowers/specs/2026-05-28-gsc-sync-design.md) — fetching strategy per level
