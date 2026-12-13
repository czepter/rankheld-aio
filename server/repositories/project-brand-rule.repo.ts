import { asc, eq } from "drizzle-orm";

import { db } from "#server/db";
import { projectBrandRules } from "#server/db/schema.postgres";
import type {
  BrandRuleEffect,
  BrandRuleMode,
} from "~~/shared/utils/brand-match";

export type BrandRuleRow = {
  effect: BrandRuleEffect;
  mode: BrandRuleMode;
  term: string;
  normalizedTerm: string;
};

export async function listByProjectId(
  projectId: number,
): Promise<BrandRuleRow[]> {
  return db
    .select({
      effect: projectBrandRules.effect,
      mode: projectBrandRules.mode,
      term: projectBrandRules.term,
      normalizedTerm: projectBrandRules.normalizedTerm,
    })
    .from(projectBrandRules)
    .where(eq(projectBrandRules.projectId, projectId))
    .orderBy(asc(projectBrandRules.id));
}

/**
 * Replaces the whole list in one transaction. The caller has normalised and
 * de-duplicated `rows` and enforced the limit.
 */
export async function replaceForProject(
  projectId: number,
  rows: BrandRuleRow[],
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .delete(projectBrandRules)
      .where(eq(projectBrandRules.projectId, projectId));
    if (rows.length === 0) return;
    await tx.insert(projectBrandRules).values(
      rows.map((row) => ({
        projectId,
        effect: row.effect,
        mode: row.mode,
        term: row.term,
        normalizedTerm: row.normalizedTerm,
      })),
    );
  });
}
