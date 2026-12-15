/* The heads of the comparison: one column per page, two or three. */
import type {
  ComparisonPageReason,
  ComparisonPageStatus,
  PageComparisonDto,
} from "~~/shared/types/page-comparison";

export type ColumnColor = "blue" | "orange" | "grey";
/** Own page, first rival, second rival. */
export const COLUMN_COLOR: ColumnColor[] = ["blue", "orange", "grey"];
export const COLUMN_BAR_CLASS: Record<ColumnColor, string> = {
  blue: "bg-blue",
  orange: "bg-orange",
  grey: "bg-grey-series",
};
export const COLUMN_BORDER_CLASS: Record<ColumnColor, string> = {
  blue: "border-blue",
  orange: "border-orange",
  grey: "border-grey-series",
};

/**
 * A run stops looking after this long. The server gives a run 30 minutes
 * (`RUN_DEADLINE_MS`), plus two for the job to report back.
 */
export const RUN_DEADLINE_MS = 30 * 60 * 1000;
export const RUN_GRACE_MS = 2 * 60 * 1000;
/**
 * A run that has not started waits in the queue behind other runs; the server
 * fails it after this long (`STALE_RUNNING_MS`).
 */
export const QUEUE_WAIT_MS = 6 * 60 * 60 * 1000;

export type Translate = (
  key: string,
  named?: Record<string, unknown>,
  plural?: number,
) => string;

export type ColumnModel = {
  slot: number;
  color: ColumnColor;
  domain: string;
  path: string;
  isOwn: boolean;
  rank: number | null;
  scoreTotal: number | null;
  /** The big text: the score, or a dash. */
  scoreText: string;
  /** "Platz 19" or "nicht in den Top 20". */
  rankText: string;
  /** The small text under the score: "von 100 · Platz 19", "Wartet", "Platz 2". */
  subText: string;
  status: ComparisonPageStatus;
  statusReason: ComparisonPageReason | null;
  progressPct: number;
  reasonKind: "blocked" | "failed" | null;
  blocked: boolean;
  /** The page was read; without it only the SERP facts exist. */
  read: boolean;
};

const STATUS_KEY: Partial<Record<ComparisonPageStatus, string>> = {
  queued: "pageComparison.status.queued",
  fetching: "pageComparison.status.fetching",
  lighthouse: "pageComparison.status.lighthouse",
  done: "pageComparison.status.done",
};

export function progressPct(page: {
  status: ComparisonPageStatus;
  lighthouseRunsDone: number;
  lighthouseRunsTotal: number;
}): number {
  switch (page.status) {
    case "queued":
      return 0;
    case "fetching":
      return 20;
    case "lighthouse":
      return page.lighthouseRunsTotal > 0
        ? Math.round(
            40 +
              (60 * Math.min(page.lighthouseRunsDone, page.lighthouseRunsTotal)) /
                page.lighthouseRunsTotal,
          )
        : 40;
    default:
      return 100;
  }
}

export function buildColumns(
  cmp: Pick<PageComparisonDto, "pages" | "status">,
  t: Translate,
): ColumnModel[] {
  return cmp.pages.map((page) => {
    const rank = page.serp?.rank ?? null;
    const scoreTotal = page.score?.total ?? null;
    const rankText =
      rank === null
        ? t("pageComparison.notTop20")
        : t("pageComparison.rank", { n: rank });
    const statusKey = STATUS_KEY[page.status];
    const showStatus = cmp.status === "running" && statusKey !== undefined;
    const subText = showStatus
      ? t(statusKey)
      : scoreTotal === null
        ? rankText
        : `${t("pageComparison.of100")} · ${rankText}`;
    return {
      slot: page.slot,
      color: COLUMN_COLOR[page.slot] ?? "grey",
      domain: page.domain,
      path: page.path,
      isOwn: page.role === "own",
      rank,
      scoreTotal: showStatus ? null : scoreTotal,
      scoreText: !showStatus && scoreTotal !== null ? String(scoreTotal) : "–",
      rankText,
      subText,
      status: page.status,
      statusReason: page.statusReason,
      progressPct: progressPct(page),
      reasonKind:
        page.status === "blocked"
          ? "blocked"
          : page.status === "failed"
            ? "failed"
            : null,
      blocked: page.status === "blocked",
      read: page.signals !== null,
    };
  });
}
