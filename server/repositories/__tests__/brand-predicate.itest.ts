// The SQL brand classifier against the same case table as the pure
// `classifyBrand` (shared/utils/__fixtures__/brand-match-cases.ts): the two
// implementations must agree on every row. Runs against TEST_DATABASE_URL only.

import { sql } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import { classifiedQueriesSql } from "#server/repositories/gsc-daily-query.repo";
import { describeIntegration } from "#server/test/harness";
import {
  canonicalBrandSpec,
  classifyBrand,
  type BrandSegment,
} from "~~/shared/utils/brand-match";
import { BRAND_MATCH_CASES } from "~~/shared/utils/__fixtures__/brand-match-cases";

async function sqlSegment(
  query: string,
  spec: ReturnType<typeof canonicalBrandSpec>,
  segment: BrandSegment,
): Promise<boolean> {
  const rows = (await db.execute(sql`
    SELECT c.is_brand AS "isBrand"
    FROM (${classifiedQueriesSql(sql`SELECT ${query}::text AS query`, spec)}) c
  `)) as unknown as { isBrand: boolean }[];
  const isBrand = rows[0]!.isBrand;
  return segment === "brand" ? isBrand : !isBrand;
}

describeIntegration("classifiedQueriesSql", () => {
  for (const testCase of BRAND_MATCH_CASES) {
    it(`${testCase.name}: SQL and classifyBrand agree`, async () => {
      const spec = canonicalBrandSpec(testCase.spec);

      const pure = classifyBrand(testCase.query, spec);
      const brandSide = await sqlSegment(testCase.query, spec, "brand");
      const nonBrandSide = await sqlSegment(testCase.query, spec, "non_brand");

      expect(pure).toBe(testCase.expected);
      expect(brandSide).toBe(testCase.expected === "brand");
      expect(nonBrandSide).toBe(testCase.expected === "non_brand");
    });
  }

  it("treats the two sides as a partition: exactly one is true", async () => {
    const spec = canonicalBrandSpec({
      terms: ["acme"],
      rules: [{ effect: "not_brand", mode: "contains", term: "acme pie" }],
    });
    for (const query of ["acme", "acme pie", "other", "  ACME   login "]) {
      const brandSide = await sqlSegment(query, spec, "brand");
      const nonBrandSide = await sqlSegment(query, spec, "non_brand");
      expect(brandSide).not.toBe(nonBrandSide);
    }
  });
});
