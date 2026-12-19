import * as bingSiteRepo from "#server/repositories/bing-site.repo";
import type { BrandScope } from "#server/repositories/gsc-daily-query.repo";
import type { SearchPerformanceSource } from "~~/shared/utils/search-performance-sources";
import { classifyBrand } from "~~/shared/utils/brand-match";

/**
 * Where the blocks below the KPI strips take their Bing figures from: the
 * site id when the source includes Bing and Bing can answer, else null.
 * Bing has no country split, so a country filter leaves Bing out.
 */
export async function bingSiteIdFor(
  projectId: number,
  source: SearchPerformanceSource,
  country: string,
): Promise<number | null> {
  if (source === "google" || country !== "all") return null;
  const row = await bingSiteRepo.findByProjectIdWithConnection(projectId);
  return row ? row.site.id : null;
}

/** Keeps the entries whose query text falls into the brand scope. */
export function inBrandScope<T>(
  entries: ReadonlyMap<string, T>,
  scope: BrandScope | undefined,
): Map<string, T> {
  if (!scope) return new Map(entries);
  return new Map(
    [...entries].filter(
      ([key]) => classifyBrand(key, scope.spec) === scope.segment,
    ),
  );
}
