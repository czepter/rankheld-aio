import { drizzleAdapter } from "better-auth/adapters/drizzle";

import { db } from "#server/db";
import {
  account,
  session,
  user,
  verification,
} from "#server/db/schema.postgres";

/**
 * Better Auth's persistence adapter.
 *
 * This exists so server/utils/auth.ts does not have to import `db` and the
 * table objects itself (spec 5.1). Better Auth owns these four tables end to
 * end — it issues its own INSERT/SELECT/UPDATE against them and there is no
 * seam at which a hand-written repository function could intercept that — so
 * handing it the Drizzle client is irreducible. What is not irreducible is
 * *where* that happens: the repository layer is where a database handle
 * legitimately lives, and keeping it here means the layering rule needs no
 * exemption for the auth module.
 *
 * Only these four tables are exposed. Better Auth cannot reach `projects`,
 * `gsc_connections` or anything else through this adapter.
 */
export function authDatabaseAdapter() {
  return drizzleAdapter(db, {
    provider: "pg",
    schema: { user, session, account, verification },
  });
}
