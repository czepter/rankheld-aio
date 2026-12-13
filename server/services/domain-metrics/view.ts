import type { DomainMetricRow } from "#server/repositories/domain-metric.repo";
import type { DomainMetric } from "~~/shared/types/domain-metrics";

export function toDomainMetric(row: DomainMetricRow): DomainMetric {
  return {
    domain: row.domain,
    day: row.day,
    fetchedAt: row.fetchedAt.toISOString(),
    estimatedTraffic: row.estimatedTraffic,
    organicKeywords: row.organicKeywords,
    rank: row.rank,
    referringDomains: row.referringDomains,
    backlinks: row.backlinks,
    spamScore: row.spamScore,
    market: {
      locationCode: row.locationCode,
      languageCode: row.languageCode,
    },
  };
}
