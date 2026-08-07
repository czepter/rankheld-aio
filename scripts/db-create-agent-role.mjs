#!/usr/bin/env node
// Creates (or re-grants) `rankheld_agent_ro`: a SELECT-only Postgres role for
// automation to use when it needs to look at the development database.
//
// Why this exists: an agent-run diagnostic once opened a connection with the
// application's own credentials and deleted every project row from the
// development database. The application legitimately needs DELETE, so the fix
// is not to weaken its role — it is to give automation a role that physically
// cannot write, and point automation at that instead.
//
// After running this, put the read-only url in .env as AGENT_DATABASE_URL and
// use it for every inspection query. The database then refuses writes rather
// than relying on an instruction being followed.
//
// Usage: pnpm db:agent-role

import "dotenv/config";

import { randomBytes } from "node:crypto";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}

const databaseName = new URL(url).pathname.replace(/^\/+|\/+$/g, "");
const roleName = "rankheld_agent_ro";

// Never ship a default password. Take one from the environment if given,
// otherwise mint a random one and print the resulting url once so it can be
// pasted into .env.
const suppliedPassword = process.env.AGENT_DB_PASSWORD;
const generatedPassword = randomBytes(24).toString("base64url");

const sql = postgres(url, { max: 1 });

async function main() {
  const existing =
    await sql`select 1 as x from pg_roles where rolname = ${roleName}`;

  const quote = (value) => `'${value.replace(/'/g, "''")}'`;
  let printedPassword = null;

  if (existing.length === 0) {
    printedPassword = suppliedPassword ?? generatedPassword;
    await sql.unsafe(
      `CREATE ROLE ${roleName} LOGIN PASSWORD ${quote(printedPassword)}`,
    );
    console.log(`created role ${roleName}`);
  } else if (suppliedPassword) {
    printedPassword = suppliedPassword;
    await sql.unsafe(
      `ALTER ROLE ${roleName} PASSWORD ${quote(printedPassword)}`,
    );
    console.log(
      `role ${roleName} exists; password rotated from AGENT_DB_PASSWORD`,
    );
  } else {
    // Re-running to refresh grants must not silently invalidate the url
    // already sitting in .env.
    console.log(
      `role ${roleName} already exists; leaving its password unchanged ` +
        `(set AGENT_DB_PASSWORD to rotate it)`,
    );
  }

  await sql.unsafe(
    `GRANT CONNECT ON DATABASE "${databaseName}" TO ${roleName}`,
  );
  await sql.unsafe(`GRANT USAGE ON SCHEMA public TO ${roleName}`);
  await sql.unsafe(
    `GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${roleName}`,
  );
  await sql.unsafe(
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO ${roleName}`,
  );

  // Explicit belt-and-braces: never let this role write, even if a future
  // migration grants broadly to PUBLIC.
  await sql.unsafe(
    `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA public FROM ${roleName}`,
  );

  console.log(`granted SELECT-only on ${databaseName} to ${roleName}`);

  if (printedPassword) {
    const host = new URL(url);
    console.log(
      `\nAdd to .env (shown once):\nAGENT_DATABASE_URL=postgres://${roleName}:${encodeURIComponent(printedPassword)}@${host.host}/${databaseName}`,
    );
  }
}

main()
  .catch((error) => {
    console.error(String(error.message));
    process.exitCode = 1;
  })
  .finally(() => sql.end());
