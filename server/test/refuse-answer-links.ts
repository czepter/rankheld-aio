import { sql } from "drizzle-orm";

import { db } from "#server/db";

/**
 * Runs `fn` while Postgres refuses every insert into `research_search_answers`:
 * a failure of the database itself, which aborts a surrounding transaction.
 */
export async function refusingAnswerLinks<T>(fn: () => Promise<T>): Promise<T> {
  await db.execute(
    sql`alter table research_search_answers add constraint test_refuse_links check (false) not valid`,
  );
  try {
    return await fn();
  } finally {
    await db.execute(
      sql`alter table research_search_answers drop constraint test_refuse_links`,
    );
  }
}
