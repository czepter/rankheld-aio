import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import type { Actor } from "#server/services/context";
import { requireProjectAccess } from "#server/services/projects/access";
import { withDbRetry } from "#server/utils/db-retry";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { GscCountriesResponse } from "~~/shared/types/gsc-brand";
import { countryName } from "~~/shared/utils/country-names";

export const MAX_COUNTRY_OPTIONS = 50;

/**
 * The countries the project has Search Console data for in the selected range,
 * most clicks first, at most 50, with their names in German and English. This
 * fills the country select; a country in the URL that is not listed stays
 * selectable on the client and shows the empty state.
 */
export async function getProjectCountries(
  actor: Actor,
  projectCuid: string,
  filters: Pick<ProjectPerformanceRequestFilters, "startDate" | "endDate">,
): Promise<GscCountriesResponse> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const properties = await gscPropertyRepo.findByProjectIds([project.id]);

  const rows = await withDbRetry(() =>
    gscDailyRepo.countriesByClicks(
      properties.map((property) => property.id),
      filters.startDate,
      filters.endDate,
      MAX_COUNTRY_OPTIONS,
    ),
  );

  return {
    countries: rows.map((row) => ({
      code: row.country,
      name: {
        de: countryName(row.country, "de"),
        en: countryName(row.country, "en"),
      },
      clicks: row.clicks,
    })),
  };
}
