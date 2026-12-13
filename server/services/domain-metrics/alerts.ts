/** What a new reading of a watched domain is worth a mail for (RANKH-88). */
import {
  RANK_DROP_POINTS,
  TRAFFIC_DROP_MIN_VISITS,
  TRAFFIC_DROP_SHARE,
} from "~~/shared/utils/domain-metrics";
import type { DomainAlert, WatchedLink } from "~~/shared/types/domain-metrics";

type Reading = {
  estimatedTraffic: number | null;
  rank: number | null;
  lostLinks: WatchedLink[] | null;
  spamLinks: WatchedLink[] | null;
};

const linkKey = (link: WatchedLink) =>
  `${link.sourceUrl}\n${link.targetUrl ?? ""}`;

/** The provider keeps a link marked for a while; only unreported ones count. */
function unseen(
  now: WatchedLink[] | null,
  before: WatchedLink[] | null | undefined,
): WatchedLink[] {
  const seen = new Set((before ?? []).map(linkKey));
  return (now ?? []).filter((link) => !seen.has(linkKey(link)));
}

/** Without a reading before, there is nothing to have dropped from. */
export function domainAlerts(
  now: Reading,
  before: Reading | undefined,
): DomainAlert[] {
  if (!before) return [];
  const alerts: DomainAlert[] = [];

  const [from, to] = [before.estimatedTraffic, now.estimatedTraffic];
  if (
    from !== null &&
    to !== null &&
    from - to >= TRAFFIC_DROP_MIN_VISITS &&
    from - to >= from * TRAFFIC_DROP_SHARE
  ) {
    alerts.push({ kind: "traffic_drop", from, to });
  }
  if (
    before.rank !== null &&
    now.rank !== null &&
    before.rank - now.rank >= RANK_DROP_POINTS
  ) {
    alerts.push({ kind: "rank_drop", from: before.rank, to: now.rank });
  }

  const lost = unseen(now.lostLinks, before.lostLinks);
  if (lost.length > 0) alerts.push({ kind: "links_lost", links: lost });
  const spam = unseen(now.spamLinks, before.spamLinks);
  if (spam.length > 0) alerts.push({ kind: "spam_links", links: spam });

  return alerts;
}
