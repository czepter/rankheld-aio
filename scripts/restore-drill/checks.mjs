// Läuft IM Prüfcontainer (dem gebauten App-Image, nach /app/drill/ gemountet),
// nur im internen Netz. Liest den GSC-Schlüssel über stdin und gibt genau eine
// JSON-Zeile aus: Zahlen, Daten, Ja/Nein. Keine Adressen, Namen, Domains,
// Suchbegriffe oder Fehlertexte.

import { lookup } from "node:dns/promises";
import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { connect } from "node:net";
import { join } from "node:path";

import { hashPassword } from "better-auth/crypto";
import postgres from "postgres";

import { decryptValue, findRawRoot } from "./lib.mjs";

const stdin = [];
for await (const chunk of process.stdin) stdin.push(chunk);
const { gscKey } = JSON.parse(Buffer.concat(stdin).toString("utf8"));

const { DATABASE_URL, APP_URL, RAW_DIR, ARCHIVE_TIME, PROBE_HOSTS } =
  process.env;
const sql = postgres(DATABASE_URL, { max: 1, onnotice: () => {} });
const results = [];

/** Nur die Fehlerklasse: der Meldungstext kann Daten enthalten. */
function errorClass(error) {
  const code = String(error?.code ?? "");
  if (/^[A-Z0-9_]{2,30}$/.test(code)) return code;
  return /^[A-Za-z]{2,40}$/.test(error?.name) ? error.name : "Error";
}

async function check(id, label, work) {
  try {
    const { passed, detail } = await work();
    results.push({ id, label, passed, detail });
  } catch (error) {
    results.push({
      id,
      label,
      passed: false,
      detail: `Prüfung abgebrochen (${errorClass(error)})`,
    });
  }
}

function request(path, { cookie, body } = {}) {
  return fetch(`${APP_URL}${path}`, {
    method: body ? "POST" : "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(60_000),
    headers: {
      origin: APP_URL,
      ...(cookie ? { cookie } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

/** Alle Wege zu einem Projekt, wie `reachableBy` in project.repo.ts. */
const ACCESS = `
  select user_id, id as project_id from projects
  union select user_id, project_id from project_members
  union select tm.user_id, p.id from team_members tm
    join projects p on p.team_id = tm.team_id`;

let account = null;
let cookie = null;

await check("login", "Anmeldung", async () => {
  [account] = await sql.unsafe(`
    select a.id as account_id, u.id as user_id, u.email,
           count(distinct x.project_id)::int as projects
      from account a
      join "user" u on u.id = a.user_id
      left join (${ACCESS}) x on x.user_id = u.id
     where a.provider_id = 'credential' and u.banned_at is null
     group by a.id, u.id, u.email
     order by projects desc, u.id
     limit 1`);
  if (!account) {
    return { passed: false, detail: "kein Konto mit Passwort in der Kopie" };
  }
  /* Nur in der Kopie: ein zufälliges Passwort mit dem Hasher der App. */
  const password = randomBytes(24).toString("base64url");
  const hash = await hashPassword(password);
  await sql`update account set password = ${hash} where id = ${account.account_id}`;

  const wrong = await request("/api/auth/sign-in/email", {
    body: { email: account.email, password: `${password}x` },
  });
  const right = await request("/api/auth/sign-in/email", {
    body: { email: account.email, password },
  });
  const cookies = right.headers.getSetCookie();
  if (right.ok && cookies.some((c) => c.includes("session_token"))) {
    cookie = cookies.map((c) => c.split(";")[0]).join("; ");
  }
  return {
    passed: cookie !== null && wrong.status === 401,
    detail:
      `richtiges Passwort: HTTP ${right.status}, ` +
      `falsches Passwort: HTTP ${wrong.status}`,
  };
});

await check("projects", "Projekte je Konto", async () => {
  if (!cookie) return { passed: false, detail: "nicht prüfbar ohne Anmeldung" };
  const expected = await sql.unsafe(
    `select distinct p.cuid from (${ACCESS}) x
       join projects p on p.id = x.project_id where x.user_id = $1`,
    [account.user_id],
  );
  const [{ total }] = await sql`select count(*)::int as total from projects`;
  const response = await request("/api/projects", { cookie });
  if (!response.ok) {
    return { passed: false, detail: `Projektliste: HTTP ${response.status}` };
  }
  const listed = new Set((await response.json()).projects.map((p) => p.id));
  const same =
    listed.size === expected.length &&
    expected.every((row) => listed.has(row.cuid));
  const [foreign] = await sql`
    select cuid from projects
     where cuid <> all(${expected.map((row) => row.cuid)}) limit 1`;
  let foreignStatus = null;
  if (foreign) {
    const denied = await request(`/api/projects/${foreign.cuid}/overview`, {
      cookie,
    });
    foreignStatus = denied.status;
  }
  return {
    passed:
      same &&
      expected.length > 0 &&
      (foreignStatus === null || [403, 404].includes(foreignStatus)),
    detail:
      `erwartet ${expected.length}, geliefert ${listed.size}, gesamt ${total}` +
      (foreignStatus === null
        ? ", kein fremdes Projekt zum Gegenprüfen"
        : `, fremdes Projekt: HTTP ${foreignStatus}`),
  };
});

await check("history", "Ranking-Verlauf", async () => {
  const [all] = await sql`
    select count(distinct serp_keyword_id)::int as keywords,
           count(*)::int as points,
           max(date)::text as newest
      from serp_rankings`;
  let passed = all.points > 0;
  let detail =
    `${all.keywords} Suchbegriffe mit Verlauf, ${all.points} Messpunkte, ` +
    `neuester ${all.newest ?? "keiner"}`;
  if (!cookie) return { passed, detail: `${detail}; App nicht abgefragt` };
  const [tracked] = await sql.unsafe(
    `select p.cuid as project, t.cuid as keyword,
            max(r.date)::text as newest,
            (max(r.date) - 60)::text as oldest
       from (${ACCESS}) x
       join projects p on p.id = x.project_id
       join tracked_keywords t on t.project_id = p.id
       join serp_rankings r on r.serp_keyword_id = t.serp_keyword_id
      where x.user_id = $1
      group by p.cuid, t.cuid
      order by count(*) desc
      limit 1`,
    [account.user_id],
  );
  if (!tracked) {
    return { passed, detail: `${detail}; Konto hat keinen Verlauf` };
  }
  const response = await request(
    `/api/projects/${tracked.project}/tracked-keywords/${tracked.keyword}/history` +
      `?startDate=${tracked.oldest}&endDate=${tracked.newest}`,
    { cookie },
  );
  const points = response.ok ? (await response.json()).history.length : 0;
  return {
    passed: passed && points > 0,
    detail: `${detail}; App liefert ${points} Punkte (HTTP ${response.status})`,
  };
});

await check("decrypt", "Entschlüsselung", async () => {
  const columns = await sql`
    select table_name, column_name from information_schema.columns
     where table_schema = 'public' and column_name like '%\_encrypted'
     order by 1, 2`;
  let ok = 0;
  let failed = 0;
  const parts = [];
  for (const { table_name: table, column_name: column } of columns) {
    const rows = await sql`
      select ${sql(column)} as value from ${sql(table)}
       where ${sql(column)} is not null`;
    let good = 0;
    for (const row of rows) {
      try {
        decryptValue(row.value, gscKey);
        good += 1;
      } catch {
        failed += 1;
      }
    }
    ok += good;
    parts.push(`${table}.${column} ${good}/${rows.length}`);
  }
  return {
    passed: failed === 0 && ok > 0,
    detail:
      `${ok} lesbar, ${failed} nicht lesbar` +
      (ok + failed === 0 ? " (keine Werte, Schlüssel nicht prüfbar)" : "") +
      ` [${parts.join("; ")}]`,
  };
});

async function listFiles(dir, prefix = "") {
  const files = [];
  for (const entry of await readdir(join(dir, prefix), {
    withFileTypes: true,
  })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) files.push(...(await listFiles(dir, path)));
    else files.push(path);
  }
  return files;
}

await check("raw", "Rohdaten (serp-raw)", async () => {
  const columns = await sql`
    select c.table_name, c.column_name,
           exists (select 1 from information_schema.columns f
                    where f.table_schema = 'public'
                      and f.table_name = c.table_name
                      and f.column_name = 'fetched_at') as dated
      from information_schema.columns c
     where c.table_schema = 'public' and c.column_name like '%raw\_storage\_key'`;
  const referenced = new Map();
  for (const { table_name: table, column_name: column, dated } of columns) {
    const fetched = dated ? sql`fetched_at` : sql`null::timestamptz`;
    const rows = await sql`
      select ${sql(column)} as key, ${fetched} as fetched_at
        from ${sql(table)} where ${sql(column)} is not null`;
    for (const row of rows) referenced.set(row.key, row.fetched_at);
  }
  const files = await listFiles(RAW_DIR);
  const root = findRawRoot(files, referenced.keys());
  const present = new Set(files);
  const archiveTime = new Date(ARCHIVE_TIME);
  const count = { ok: 0, missing: 0, newer: 0, broken: 0 };
  for (const [key, fetchedAt] of referenced) {
    const path = root ? `${root}/${key}` : key;
    if (!present.has(path)) {
      /* Nach dem Archiv geholt: kann darin nicht enthalten sein. */
      if (fetchedAt && fetchedAt > archiveTime) count.newer += 1;
      else count.missing += 1;
      continue;
    }
    try {
      JSON.parse(await readFile(join(RAW_DIR, path), "utf8"));
      count.ok += 1;
    } catch {
      count.broken += 1;
    }
  }
  return {
    passed:
      count.missing === 0 &&
      count.broken === 0 &&
      (referenced.size === 0 || count.ok > 0),
    detail:
      `${referenced.size} referenziert: ${count.ok} lesbar, ` +
      `${count.missing} fehlen, ${count.broken} kaputt, ` +
      `${count.newer} neuer als das Archiv`,
  };
});

function reachable(host, port) {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(4000, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

await check("egress", "Kein Zugang nach außen (Prüfcontainer)", async () => {
  const dns = await Promise.race([
    lookup("example.com").then(
      () => true,
      () => false,
    ),
    new Promise((resolve) => setTimeout(resolve, 8000, false)),
  ]);
  const internet = await reachable("1.1.1.1", 443);
  let host = false;
  for (const target of (PROBE_HOSTS ?? "").split(",").filter(Boolean)) {
    const [address, port] = target.split(":");
    host ||= await reachable(address, Number(port));
  }
  const state = (open) => (open ? "OFFEN" : "gesperrt");
  return {
    passed: !dns && !internet && !host,
    detail: `DNS ${state(dns)}, Internet ${state(internet)}, Host ${state(host)}`,
  };
});

await sql.end({ timeout: 5 });
process.stdout.write(`${JSON.stringify({ results })}\n`);
process.exit(0);
