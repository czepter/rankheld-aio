import { randomBytes } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, expect, it } from "vitest";

import { resolveTestDatabaseUrlIdempotent } from "#server/test/env";
import { describeIntegration } from "#server/test/harness";

/**
 * Migration 0091 renames the Google tables into the tables every analytics
 * source uses. Stored days must come through unchanged, including the ones
 * already compressed. The test builds its own database at 0090, fills it and
 * migrates it; it touches nothing else.
 */
const MIGRATIONS = "./server/db/migrations/postgres";
const NEW_TAG = "0091_analytics_sources";

describeIntegration("migration 0091: analytics sources", () => {
  const name = `analytics_migration_${randomBytes(6).toString("hex")}_test`;
  let admin: postgres.Sql;
  let scratch: postgres.Sql;
  let scratchUrl = "";
  let before = "";

  const runMigrations = async (folder: string) => {
    const client = postgres(scratchUrl, { max: 1, onnotice: () => {} });
    try {
      await migrate(drizzle(client), { migrationsFolder: folder });
    } finally {
      await client.end();
    }
  };

  /** Every stored number of both archives, in a stable order. */
  const snapshot = async (daily: string, landing: string) => {
    const days = await scratch.unsafe(
      `select date, sessions, active_users, engaged_sessions, key_events, revenue, fetched_at from ${daily} order by date`,
    );
    const pages = await scratch.unsafe(
      `select date, host, landing_path, sessions, active_users, engaged_sessions, key_events, revenue, fetched_at from ${landing} order by date, host, landing_path`,
    );
    return JSON.stringify([days, pages]);
  };

  beforeAll(async () => {
    const url = new URL(resolveTestDatabaseUrlIdempotent()!);
    admin = postgres(url.toString(), { max: 1, onnotice: () => {} });
    await admin.unsafe(`create database "${name}"`);
    url.pathname = `/${name}`;
    scratchUrl = url.toString();

    // The migrations as they were before this one.
    const folder = await mkdtemp(join(tmpdir(), "rankheld-migrations-"));
    await cp(MIGRATIONS, folder, { recursive: true });
    const journalPath = join(folder, "meta", "_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8")) as {
      entries: { idx: number; tag: string }[];
    };
    const at = journal.entries.findIndex((entry) => entry.tag === NEW_TAG);
    journal.entries = journal.entries.slice(0, at);
    await writeFile(journalPath, JSON.stringify(journal));
    await runMigrations(folder);
    await rm(folder, { recursive: true, force: true });

    scratch = postgres(scratchUrl, { max: 1, onnotice: () => {} });
    await scratch.unsafe(`
      insert into "user"(id, name, email, email_verified, created_at, updated_at)
      values ('u1', 'U', 'u@example.test', true, now(), now());
      insert into projects(cuid, user_id, name, root_url)
      values ('p1', 'u1', 'P', 'https://example.test');
      insert into ga_connections(cuid, user_id, google_account_email, access_token_encrypted, refresh_token_encrypted, scopes, expires_at)
      values ('c1', 'u1', 'g@example.test', 'a', 'r', '{x}', now());
      insert into project_ga_properties(cuid, project_id, ga_connection_id, property_id, property_name)
      select 's1', p.id, c.id, '123456', 'Example property' from projects p, ga_connections c;
      insert into ga_daily
      select s.id, d::date, 10 + extract(day from d)::int, 8, 5, 2, 12.3456, now()
      from project_ga_properties s, generate_series(current_date - 120, current_date, '1 day') d;
      insert into ga_daily_landing_page
      select s.id, d::date, 'example.test', '/a', null, 7, 6, 4, 1, 3.25, now()
      from project_ga_properties s, generate_series(current_date - 120, current_date, '1 day') d;
      select compress_chunk(c) from show_chunks('ga_daily', older_than => interval '30 days') c;
      select compress_chunk(c) from show_chunks('ga_daily_landing_page', older_than => interval '30 days') c;
    `);
    before = await snapshot("ga_daily", "ga_daily_landing_page");

    await runMigrations(MIGRATIONS);
  }, 120_000);

  afterAll(async () => {
    await scratch?.end();
    await admin?.unsafe(`drop database if exists "${name}" with (force)`);
    await admin?.end();
  });

  it("keeps every stored number, compressed chunks included", async () => {
    expect(
      await snapshot("analytics_daily", "analytics_daily_landing_page"),
    ).toBe(before);
    const compressed = await scratch`
      select hypertable_name, count(*) filter (where is_compressed)::int as compressed
      from timescaledb_information.chunks
      where hypertable_name in ('analytics_daily', 'analytics_daily_landing_page')
      group by hypertable_name`;
    expect(compressed).toHaveLength(2);
    for (const row of compressed) expect(row.compressed).toBeGreaterThan(0);
    const policies = await scratch`
      select hypertable_name from timescaledb_information.jobs
      where proc_name = 'policy_compression' and hypertable_name like 'analytics%'`;
    expect(policies).toHaveLength(2);
  });

  it("marks existing sources as Google", async () => {
    const rows = await scratch`
      select provider, site_id, site_name, token_connection_id, base_url, ga_connection_id is not null as bound
      from project_analytics_sources`;
    expect(rows).toEqual([
      {
        provider: "google",
        site_id: "123456",
        site_name: "Example property",
        token_connection_id: null,
        base_url: null,
        bound: true,
      },
    ]);
  });

  it("takes null for a metric a source does not measure", async () => {
    await scratch`
      insert into analytics_daily
      select id, current_date - 100, 1, 1, null, null, null, now()
      from project_analytics_sources
      on conflict (project_analytics_source_id, date) do update
      set engaged_sessions = excluded.engaged_sessions,
          key_events = excluded.key_events,
          revenue = excluded.revenue`;
    const [row] = await scratch`
      select engaged_sessions, key_events, revenue from analytics_daily
      where date = current_date - 100`;
    expect(row).toEqual({
      engaged_sessions: null,
      key_events: null,
      revenue: null,
    });
  });

  it("refuses a connection of the wrong kind", async () => {
    await scratch`
      insert into analytics_token_connections(cuid, user_id, provider, label, token_encrypted)
      values ('t1', 'u1', 'umami', 'Umami', 'x')`;
    await expect(
      scratch`
        update project_analytics_sources
        set token_connection_id = (select id from analytics_token_connections)`,
    ).rejects.toThrow(/project_analytics_sources_connection_check/);
  });
});
