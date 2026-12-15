import {
  forbidsIndexing,
  headerForbidsIndexing,
} from "#server/services/crawl/extract-page-signals";
import type { PageComparisonSignals } from "~~/shared/types/page-comparison";
import { sameUrl } from "~~/shared/utils/page-comparison-url";

type Reason = PageComparisonSignals["search"]["notIndexableReasons"][number];

export function assessIndexability(i: {
  httpStatus: number | null;
  noindex: boolean;
  xRobotsTag: string | null;
  metaRobots: string | null;
  canonicalHtml: string | null;
  canonicalHeader: string | null;
  finalUrl: string;
}): { indexable: boolean; reasons: Reason[] } {
  const reasons: Reason[] = [];
  if (i.httpStatus === null || i.httpStatus < 200 || i.httpStatus >= 300) {
    reasons.push("http_status");
  }
  const meta =
    i.metaRobots
      ?.toLowerCase()
      .split(",")
      .some((directive) => forbidsIndexing(directive.trim())) ?? false;
  const header = headerForbidsIndexing(i.xRobotsTag);
  if (meta) reasons.push("noindex_meta");
  if (header || (i.noindex && !meta)) reasons.push("noindex_header");
  const elsewhere = [i.canonicalHtml, i.canonicalHeader].some(
    (canonical) => canonical && !sameUrl(canonical, i.finalUrl),
  );
  if (elsewhere) reasons.push("canonical_elsewhere");
  return { indexable: reasons.length === 0, reasons };
}
