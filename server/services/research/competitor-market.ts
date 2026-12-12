import type { ProjectRow } from "#server/repositories/project.repo";
import { ServiceError } from "#server/services/errors";
import type { DomainMarket } from "~~/shared/types/domain-research";

import { resolveMarket, type ResolvedMarket } from "./market";

/**
 * The market of a competitor research request, ready to send.
 *
 * `resolveMarket` writes the language back in the spelling of the coverage list
 * (`zh-TW`, not `zh-tw`), so `de` and `DE` are one market and one cache row.
 * A market the provider is known not to cover (`basic`) is 422
 * `market_not_covered` before anything is sent: both calls are Labs calls, they
 * have no fallback, and a paid request that must fail is never sent. A market
 * whose coverage was never loaded (`unknown`) is let through: nobody has said it
 * is uncovered.
 */
export async function resolveCompetitorMarket(
  project: ProjectRow,
  input: { locationCode?: number; languageCode?: string },
): Promise<ResolvedMarket> {
  const market = await resolveMarket(project, input);
  if (market.coverage === "basic") {
    throw new ServiceError(
      422,
      "The data provider has no research data for this market",
      { code: "market_not_covered" },
    );
  }
  return market;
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
