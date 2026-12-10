import { sql, type SQL } from "drizzle-orm";

/**
 * `1, 2, 3` as bound parameters, for `IN (${sqlList(ids)})` inside raw
 * `sql` templates, where a column object for `inArray` is not at hand.
 * The caller guards the empty list: `IN ()` is a syntax error.
 */
export function sqlList(values: readonly (string | number)[]): SQL {
  return sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );
}
