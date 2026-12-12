import * as backlinkSnapshotRepo from "#server/repositories/backlink-snapshot.repo";
import type { BacklinkFigureKey } from "~~/shared/utils/backlink-figures";
import type { BacklinkSnapshotSource } from "~~/shared/utils/backlink-archive";
import type { BacklinkHistoryPoint } from "~~/shared/types/backlinks";

/**
 * Writes of `backlink_snapshots` (RANKH-54). Figures are stored for all links
 * (the spam switch off) and the scope `subdomains` of the project's own
 * domain; a figure the provider did not send is `null`, never 0.
 */

const whole = (value: number | null | undefined): number | null =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.round(value)
    : null;

/**
 * One day from the figures of a `summary` answer. `values` is null when the
 * provider knows no links for the target: the row exists (so the due rule and
 * the chart see the day) and holds nothing.
 */
export async function writeSummarySnapshot(input: {
  projectId: number;
  day: string;
  source: Exclude<BacklinkSnapshotSource, "provider_history">;
  values: Record<BacklinkFigureKey, number | null> | null;
  ledgerEntryId: number | null;
}): Promise<BacklinkSnapshotSource> {
  const v = input.values;
  return backlinkSnapshotRepo.upsertByPriority({
    projectId: input.projectId,
    day: input.day,
    source: input.source,
    backlinks: whole(v?.backlinks),
    referringDomains: whole(v?.referringDomains),
    referringPages: whole(v?.referringPages),
    rank: whole(v?.rank),
    backlinksSpamScore: whole(v?.backlinksSpamScore),
    targetSpamScore: whole(v?.targetSpamScore),
    brokenBacklinks: whole(v?.brokenBacklinks),
    brokenPages: whole(v?.brokenPages),
    newBacklinks: null,
    lostBacklinks: null,
    newReferringDomains: null,
    lostReferringDomains: null,
    ledgerEntryId: input.ledgerEntryId,
  });
}

/** The provider's monthly points as snapshot rows on the first of each month. */
export async function writeProviderMonths(input: {
  projectId: number;
  points: readonly BacklinkHistoryPoint[];
  ledgerEntryId: number | null;
}): Promise<number> {
  for (const point of input.points) {
    await backlinkSnapshotRepo.upsertByPriority({
      projectId: input.projectId,
      day: `${point.month}-01`,
      source: "provider_history",
      backlinks: whole(point.backlinks),
      referringDomains: whole(point.referringDomains),
      referringPages: null,
      rank: null,
      backlinksSpamScore: null,
      targetSpamScore: null,
      brokenBacklinks: null,
      brokenPages: null,
      newBacklinks: whole(point.newBacklinks),
      lostBacklinks: whole(point.lostBacklinks),
      newReferringDomains: whole(point.newReferringDomains),
      lostReferringDomains: whole(point.lostReferringDomains),
      ledgerEntryId: input.ledgerEntryId,
    });
  }
  return input.points.length;
}
