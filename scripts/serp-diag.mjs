import { readFileSync } from "node:fs";
import postgres from "postgres";

// Load .env manually (no dotenv dep). Values never printed except masked host.
const env = {};
for (const line of readFileSync(
  new URL("../.env", import.meta.url),
  "utf8",
).split("\n")) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const dbUrl = env.DATABASE_URL;
const host = (dbUrl || "")
  .replace(/\/\/([^:]+):[^@]*@/, "//$1:***@")
  .replace(/\?.*$/, "");
console.log("DB target:", host || "(unset)");
console.log("BETTER_AUTH_URL:", env.BETTER_AUTH_URL || "(unset)");
console.log(
  "POSTBACK_SECRET:",
  env.DATAFORSEO_POSTBACK_SECRET ? "SET" : "EMPTY",
);
console.log("DATAFORSEO_LOGIN:", env.DATAFORSEO_LOGIN ? "SET" : "EMPTY");
console.log("---");

const sql = postgres(dbUrl, { max: 1, idle_timeout: 5, connect_timeout: 10 });

const q = async (label, query) => {
  try {
    const rows = await query;
    console.log(`\n## ${label}`);
    console.table(rows);
  } catch (e) {
    console.log(`\n## ${label}  ERROR: ${e.message}`);
  }
};

await q(
  "serp_keywords (active + measured)",
  sql`
  select
    count(*) as total,
    count(*) filter (where active) as active,
    count(*) filter (where last_measured_at is not null) as measured,
    count(*) filter (where last_enqueued_at is not null) as enqueued,
    max(last_enqueued_at) as last_enqueue,
    max(last_measured_at) as last_measure
  from serp_keywords`,
);

await q(
  "serp_task_log lifecycle",
  sql`
  select
    count(*) as total,
    count(*) filter (where retrieved_at is not null) as retrieved,
    count(*) filter (where retrieved_at is null and abandoned_at is null) as open_pending,
    count(*) filter (where abandoned_at is not null) as abandoned,
    count(*) filter (where provider_task_id is null) as null_taskid,
    min(enqueued_at) as oldest_enqueue,
    max(enqueued_at) as newest_enqueue
  from serp_task_log`,
);

await q(
  "serp_task_log recent open rows (sample 10)",
  sql`
  select provider_task_id, serp_keyword_id, enqueued_at, retrieved_at, abandoned_at
  from serp_task_log
  where retrieved_at is null
  order by enqueued_at desc
  limit 10`,
);

await q(
  "serp_rankings",
  sql`
  select count(*) as total, max(date) as latest_date, max(fetched_at) as last_fetch
  from serp_rankings`,
);

await q(
  "worker_task_events last 3d (serp-related, by name+status)",
  sql`
  select task_name, status, count(*) as n, max(created_at) as latest,
         max(error_message) as sample_error
  from worker_task_events
  where created_at > now() - interval '3 days'
    and (task_name like 'serp%' or task_name like 'daily-serp%' or task_name like '%reconcile%')
  group by task_name, status
  order by task_name, status`,
);

await sql.end();
