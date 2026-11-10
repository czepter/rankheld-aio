// The SELECTs of scripts/serp-quality-report.mjs and the loop that feeds them
// into the metrics. Nothing here opens a connection: it takes a postgres.js
// client from the caller, and uses it only through one read-only transaction.

import {
  EXPECTED_ROLE,
  WRITE_PRIVILEGES,
  addDays,
  analyzeUnit,
  buildReport,
  createUnitDayCounter,
  evaluateRoleCheck,
  projectDomain,
  toDay,
} from "./serp-quality-metrics.mjs";

const TRANSACTION_OPTIONS = "isolation level repeatable read read only";
const CURSOR_ROWS = 500;

/**
 * Start-up check. Runs before the first data query: the role must be
 * rankheld_agent_ro and hold no write privilege on any table the report reads.
 */
export async function checkReadOnlyRole(tx) {
  const [row] = await tx`
    select
      current_user::text as role,
      bool_or(has_table_privilege(current_user, t, ${WRITE_PRIVILEGES})) as can_write
    from unnest(array[
      'serp_rankings', 'serp_measurements', 'serp_keywords',
      'tracked_keywords', 'projects'
    ]) as t
  `;
  const verdict = evaluateRoleCheck({
    role: row?.role,
    canWrite: row?.can_write,
  });
  if (!verdict.ok) {
    throw new Error(
      `Abbruch vor der ersten Datenabfrage: ${verdict.reason} ` +
        `AGENT_DATABASE_URL muss auf ${EXPECTED_ROLE} zeigen (pnpm db:agent-role).`,
    );
  }
  return row.role;
}

/** Q1: one row per unit and day; ranking rows without a measurement are legacy. */
export function queryUnitDays(tx, { from, to }) {
  return tx`
    select m.serp_keyword_id, m.date::text as date, m.status,
           m.depth_requested, m.depth_fetched, m.retry_count,
           m.provider_task_id
    from serp_measurements m
    where (${from}::date is null or m.date >= ${from}::date)
      and (${to}::date is null or m.date <= ${to}::date)
    union all
    select r.serp_keyword_id, r.date::text, 'unknown_legacy'::text,
           null::integer, null::integer, null::integer, r.provider_task_id
    from serp_rankings r
    where not exists (
        select 1 from serp_measurements m
        where m.serp_keyword_id = r.serp_keyword_id and m.date = r.date
      )
      and (${from}::date is null or r.date >= ${from}::date)
      and (${to}::date is null or r.date <= ${to}::date)
  `.cursor(CURSOR_ROWS);
}

/** Q2: which project domains track which unit (inactive rows too: history). */
export function queryDomains(tx) {
  return tx`
    select tk.serp_keyword_id, sk.keyword, p.root_url, p.cuid as project_cuid
    from tracked_keywords tk
    join projects p on p.id = tk.project_id
    join serp_keywords sk on sk.id = tk.serp_keyword_id
  `;
}

/**
 * Q3: the SERPs, ordered by unit and day so a unit can be analysed and
 * dropped. Full outer join: a failed day has a measurement but no ranking,
 * a legacy day a ranking but no measurement.
 */
export function queryStream(tx, { from, to }) {
  return tx`
    select coalesce(m.serp_keyword_id, r.serp_keyword_id) as serp_keyword_id,
           coalesce(m.date, r.date)::text as date,
           m.status, m.depth_requested, m.depth_fetched, m.retry_count,
           m.provider_task_id as measurement_task_id,
           r.provider_task_id as ranking_task_id,
           r.items,
           (r.serp_keyword_id is not null) as has_ranking
    from serp_measurements m
    full outer join serp_rankings r
      on r.serp_keyword_id = m.serp_keyword_id and r.date = m.date
    where (${from}::date is null or coalesce(m.date, r.date) >= ${from}::date)
      and (${to}::date is null or coalesce(m.date, r.date) <= ${to}::date)
    order by 1, 2
  `.cursor(CURSOR_ROWS);
}

function groupDomains(rows) {
  const units = new Map();
  for (const row of rows) {
    const unit = units.get(row.serp_keyword_id) ?? {
      keyword: row.keyword,
      domains: new Map(),
    };
    const domain = projectDomain(row.root_url);
    const entry = unit.domains.get(domain) ?? { domain, projectCuids: [] };
    if (!entry.projectCuids.includes(row.project_cuid)) {
      entry.projectCuids.push(row.project_cuid);
    }
    unit.domains.set(domain, entry);
    units.set(row.serp_keyword_id, unit);
  }
  return units;
}

/**
 * Runs the whole report inside ONE read-only transaction and returns the
 * report object. options: { from, to, decisionFrom } (from / to may be null).
 */
export async function loadReportData(sql, options) {
  const from = options.from ?? null;
  const to = options.to ?? null;

  return sql.begin(TRANSACTION_OPTIONS, async (tx) => {
    const role = await checkReadOnlyRole(tx);

    const counter = createUnitDayCounter();
    let asOf = null;
    for await (const rows of queryUnitDays(tx, { from, to })) {
      for (const row of rows) {
        counter.add({
          date: row.date,
          status: row.status,
          depthRequested: row.depth_requested,
          depthFetched: row.depth_fetched,
          retryCount: row.retry_count,
          providerTaskId: row.provider_task_id,
        });
        if (asOf === null || row.date > asOf) asOf = row.date;
      }
    }

    const domainRows = await queryDomains(tx);
    const trackedUnits = groupDomains(domainRows);

    // The stream is read with a margin so the tripel at the period's edges
    // still see their neighbours; only D inside [from, to] is analysed.
    const streamFrom = from ? addDays(from, -2) : null;
    const streamTo = to ? addDays(to, 2) : null;
    const units = [];
    let current = null;
    const flush = () => {
      if (!current) return;
      const tracked = trackedUnits.get(current.id);
      units.push(
        analyzeUnit({
          serpKeywordId: current.id,
          keyword: tracked?.keyword ?? `#${current.id}`,
          days: current.days,
          domains: tracked ? [...tracked.domains.values()] : [],
          period: { from, to },
        }),
      );
      current = null;
    };
    for await (const rows of queryStream(tx, {
      from: streamFrom,
      to: streamTo,
    })) {
      for (const row of rows) {
        if (!current || current.id !== row.serp_keyword_id) {
          flush();
          current = { id: row.serp_keyword_id, days: [] };
        }
        current.days.push(
          toDay({
            date: row.date,
            status: row.status,
            depthRequested: row.depth_requested,
            depthFetched: row.depth_fetched,
            retryCount: row.retry_count,
            measurementTaskId: row.measurement_task_id,
            rankingTaskId: row.ranking_task_id,
            items: row.items,
            hasRanking: row.has_ranking,
          }),
        );
      }
    }
    flush();

    const report = buildReport({
      units,
      unitDayWeeks: counter.result(),
      options: {
        decisionFrom: options.decisionFrom,
        asOf: to ?? asOf ?? options.decisionFrom,
      },
    });
    return {
      ...report,
      meta: { role, from, to, asOf, decisionFrom: options.decisionFrom },
    };
  });
}
