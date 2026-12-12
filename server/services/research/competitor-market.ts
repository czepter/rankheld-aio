import type { ProjectRow } from "#server/repositories/project.repo";
import { ServiceError } from "#server/services/errors";
import type { DomainMarket } from "~~/shared/types/domain-research";

import { resolveMarket, type ResolvedMarket } from "./market";

/**
 * The market of a competitor research request, ready to send.
 *
 * - The language code keeps the case it was given in: `zh-TW` is not `zh-tw`.
 *   `resolveMarket` validates in lower case; the code that goes to the provider
 *   is the spelling the caller (or the project default) used.
 * - A market the provider is known not to cover is 422 `market_not_covered`
 *   before anything is sent: both calls are Labs calls, they have no fallback,
 *   and a paid request that must fail is never sent.
 */
export async function resolveCompetitorMarket(
  project: ProjectRow,
  input: { locationCode?: number; languageCode?: string },
): Promise<ResolvedMarket> {
  const market = await resolveMarket(project, input);
  const spelled = [input.languageCode?.trim(), project.defaultSerpLanguageCode]
    .filter((code): code is string => typeof code === "string" && code !== "")
    .find((code) => code.toLowerCase() === market.languageCode);
  const resolved: ResolvedMarket = spelled
    ? { ...market, languageCode: spelled }
    : market;
  if (resolved.coverage !== "full") {
    throw new ServiceError(
      422,
      "The data provider has no research data for this market",
      { code: "market_not_covered" },
    );
  }
  return resolved;
}

export function marketOf(market: ResolvedMarket): DomainMarket {
  return {
    locationCode: market.locationCode,
    locationName: market.locationName,
    languageCode: market.languageCode,
    nationalLocationCode: market.nationalLocationCode,
    nationalLocationName: market.nationalLocationName,
    isLocal: market.isLocal,
    coverage: market.coverage,
  };
}
