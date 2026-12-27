/**
 * The paid calls behind one reading of one domain: estimated traffic and
 * keyword count, the link profile, and the lost valuable and new spam links.
 * Every call goes through the provider gateway with what is left of the budget.
 */
import { billedUsdOf } from "#server/services/backlinks/gate";
import type { RunBudget } from "#server/services/backlinks/run-budget";
import type { Actor } from "#server/services/context";
import { fetchBacklinkSummary } from "#server/services/provider/calls/backlinks";
import { fetchBacklinkLinks } from "#server/services/provider/calls/backlink-tables";
import { fetchDomainRankOverview } from "#server/services/provider/calls/domain-research";
import type { ProviderEstimateOptions } from "#server/services/provider/types";
import type { ProviderFeatureKey } from "~~/shared/utils/provider-features";
import { BACKLINK_SPAM_THRESHOLD } from "~~/shared/utils/backlink-figures";
import {
  VALUABLE_LINK_MIN_RANK,
  WATCHED_LINKS_KEPT,
} from "~~/shared/utils/domain-metrics";
import type { BacklinkLinkRow } from "~~/shared/types/backlink-tables";
import type { WatchedLink } from "~~/shared/types/domain-metrics";

export type DomainReadArgs = {
  actor: Actor;
  projectCuid: string;
  host: string;
  market: { locationCode: number; languageCode: string };
  features: { labs: ProviderFeatureKey; links: ProviderFeatureKey };
  /** Rank and link counts; off where the instance has no backlink data. */
  withBacklinks: boolean;
  /** Lost and spam links, for the watch. */
  withLinks: boolean;
};

const target = (host: string) => ({
  host,
  path: "",
  scope: "subdomains" as const,
});

const linkParams = (host: string) => {
  const base = {
    target: target(host),
    mode: "one_per_domain" as const,
    offset: 0,
    limit: WATCHED_LINKS_KEPT,
  };
  return {
    lost: {
      ...base,
      change: "lost" as const,
      sort: { key: "sourceDomainRank" as const, dir: "desc" as const },
      filters: { sourceDomainRank: { min: VALUABLE_LINK_MIN_RANK } },
      includeSpam: false,
    },
    spam: {
      ...base,
      change: "new" as const,
      sort: { key: "spamScore" as const, dir: "desc" as const },
      filters: { spamScore: { min: BACKLINK_SPAM_THRESHOLD } },
      includeSpam: true,
    },
  };
};

const overviewParams = (args: DomainReadArgs) => ({
  host: args.host,
  ...args.market,
});

function contexts(args: DomainReadArgs) {
  const { actor, projectCuid, features } = args;
  return {
    labs: { actor, projectCuid, feature: features.labs },
    links: { actor, projectCuid, feature: features.links },
  };
}

/** What a reading costs: the sum of its calls, free where the cache answers unless `options.cache === "refresh"`. */
export async function estimateDomain(
  args: DomainReadArgs,
  options?: ProviderEstimateOptions,
) {
  const ctx = contexts(args);
  const links = linkParams(args.host);
  const estimates = await Promise.all([
    fetchDomainRankOverview.estimate(ctx.labs, overviewParams(args), options),
    ...(args.withBacklinks
      ? [
          fetchBacklinkSummary.estimate(
            ctx.links,
            {
              target: target(args.host),
              includeSpam: true,
            },
            options,
          ),
        ]
      : []),
    ...(args.withBacklinks && args.withLinks
      ? [
          fetchBacklinkLinks.estimate(ctx.links, links.lost, options),
          fetchBacklinkLinks.estimate(ctx.links, links.spam, options),
        ]
      : []),
  ]);

  return {
    expectedUsd: estimates.reduce((sum, e) => sum + e.expectedUsd, 0),
    maxUsd: estimates.reduce((sum, e) => sum + e.maxUsd, 0),
    units: estimates.reduce((sum, e) => sum + e.units, 0),
    pricesAsOf: estimates[0]!.pricesAsOf,
  };
}

const watched = (rows: BacklinkLinkRow[]): WatchedLink[] =>
  rows.flatMap((row) =>
    row.sourceUrl
      ? [
          {
            sourceUrl: row.sourceUrl,
            targetUrl: row.targetUrl,
            sourceRank: row.sourceDomainRank,
            spamScore: row.spamScore,
          },
        ]
      : [],
  );

export async function readDomain(
  args: DomainReadArgs,
  budget: RunBudget,
  onSend?: () => void,
) {
  const ctx = contexts(args);
  const links = linkParams(args.host);
  const paid = async <R extends { costUsd: number }>(
    call: (options: { maxCostUsd?: number; onSend?: () => void }) => Promise<R>,
  ): Promise<R> => {
    try {
      const result = await call({ maxCostUsd: budget.remaining(), onSend });
      budget.add(result.costUsd);
      return result;
    } catch (error) {
      budget.add(billedUsdOf(error));
      throw error;
    }
  };

  const overview = await paid((options) =>
    fetchDomainRankOverview(ctx.labs, overviewParams(args), options),
  );
  const summary = args.withBacklinks
    ? await paid((options) =>
        fetchBacklinkSummary(
          ctx.links,
          { target: target(args.host), includeSpam: true },
          options,
        ),
      )
    : null;
  const withLinks = args.withBacklinks && args.withLinks;
  // An unindexed domain (`found: false` / 40102) has no rows in DataForSEO's
  // backlinks index at all — skip the lost/spam calls ($0.048 saved). Do NOT
  // skip when `found: true` and `backlinks === 0`: a domain that just lost all
  // its backlinks still has `is_lost` rows for 100%-link-loss alerts.
  const fetchLinks = withLinks && (summary === null || summary.data.found);
  const lost = fetchLinks
    ? await paid((options) =>
        fetchBacklinkLinks(ctx.links, links.lost, options),
      )
    : null;
  const spam = fetchLinks
    ? await paid((options) =>
        fetchBacklinkLinks(ctx.links, links.spam, options),
      )
    : null;

  const whole = (value: number | null | undefined) =>
    value == null ? null : Math.round(value);
  const figures = summary?.data.found ? summary.data.values : null;

  return {
    estimatedTraffic: whole(overview.data.estimatedTraffic),
    organicKeywords: whole(overview.data.organicKeywords),
    rank: whole(figures?.rank),
    referringDomains: whole(figures?.referringDomains),
    backlinks: whole(figures?.backlinks),
    spamScore: whole(figures?.backlinksSpamScore),
    lostLinks: withLinks ? (lost ? watched(lost.data.rows) : []) : null,
    spamLinks: withLinks ? (spam ? watched(spam.data.rows) : []) : null,
  };
}
