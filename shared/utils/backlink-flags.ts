import type { BacklinkLinkRow } from "../types/backlink-tables";

/**
 * The flags of a link row (RANKH-55): "neu", "verloren", "defekt", "nofollow"
 * and "mehrfach" (the source page links to the target more than once, with the
 * count). One rule for the chips of the table and the flags cell of the
 * export. A flag the provider did not state (`null`) is not shown.
 */
export type BacklinkFlagKey =
  "new" | "lost" | "broken" | "nofollow" | "multiple";

export type BacklinkFlag = { key: BacklinkFlagKey; count?: number };

export function backlinkFlagsOf(
  row: Pick<
    BacklinkLinkRow,
    "isNew" | "isLost" | "isBroken" | "nofollow" | "linksCount"
  >,
): BacklinkFlag[] {
  const flags: BacklinkFlag[] = [];
  if (row.isNew === true) flags.push({ key: "new" });
  if (row.isLost === true) flags.push({ key: "lost" });
  if (row.isBroken === true) flags.push({ key: "broken" });
  if (row.nofollow === true) flags.push({ key: "nofollow" });
  if (row.linksCount !== null && row.linksCount > 1) {
    flags.push({ key: "multiple", count: row.linksCount });
  }
  return flags;
}
