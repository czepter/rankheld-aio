-- TimescaleDB extension setup
-- Required by 0003_gsc_hypertables_p2.sql and later for create_hypertable() and compression policies.
-- See docs/architecture/decisions/ADR-001-timescaledb-not-clickhouse.md.

CREATE EXTENSION IF NOT EXISTS timescaledb;
