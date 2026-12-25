import { emailStrings, fmt, type EmailLocale } from "../i18n";
import { pastDepth, type RankMovement } from "#shared/utils/rank-movement";
import { layout } from "./layout";
import { SERIF } from "./theme";
import {
  COLORS,
  alertRow,
  button,
  change,
  dataTable,
  dim,
  esc,
  figure,
  footNote,
  head,
  isoDay,
  sectionHead,
  sourceBand,
  spacer,
  statCells,
  type Direction,
} from "./ranking-parts";

export type SummaryKeywordRow = {
  keyword: string;
  /** null when the keyword is unranked on the reporting day. */
  position: number | null;
  previousPosition: number | null;
  /** positive = moved up (towards 1). null when either side is unranked. */
  change: number | null;
  /**
   * The week's movement by the app's rule, with leaving or entering the list
   * (RANKH-148); null or missing without one. Only winners and losers use it.
   */
  movement?: RankMovement | null;
  searchVolume: number | null;
};

export type SummarySerp = {
  /** The reported week's newest complete day, which `top10` speaks for. */
  asOf?: string | null;
  /** False when one of the two weeks has no complete day: no movement. */
  comparable?: boolean;
  trackedCount: number;
  visibility: number | null;
  visibilityDelta: number | null;
  avgPosition: number | null;
  /** current - previous; NEGATIVE is an improvement (see SerpComparisonDeltas). */
  avgPositionDelta: number | null;
  /** Null without a complete day in the reported week. */
  top10: number | null;
  top10Delta: number | null;
  topRankings: SummaryKeywordRow[];
  winners: SummaryKeywordRow[];
  losers: SummaryKeywordRow[];
  enteredTop10: number;
  enteredTop3: number;
  leftTop10: number;
  /** No keyword moved more than `quietThreshold` and none crossed the top 10. */
  quiet: boolean;
  quietThreshold: number;
};

export type SummaryQueryRow = {
  query: string;
  clicks: number;
  /** 0..1 */
  ctr: number;
  position: number;
  /** current - previous; negative is an improvement. */
  positionDelta: number | null;
};

export type SummaryGsc = {
  /** The period `gsc_daily` actually covers — it ends earlier than the report's week. */
  periodStart: string;
  periodEnd: string;
  clicks: number;
  clicksDelta: number | null;
  impressions: number;
  impressionsDelta: number | null;
  ctr: number;
  ctrDelta: number | null;
  position: number;
  positionDelta: number | null;
  topQueries: SummaryQueryRow[];
};

/** Keys of the fix rules and steps the mail has a sentence for. */
const FIX_RULE_STRINGS = {
  "fix-http-errors": "ruleFixHttpErrors",
  "fix-noindex-with-traffic": "ruleFixNoindexWithTraffic",
  "fix-canonical-elsewhere": "ruleFixCanonicalElsewhere",
  "fix-left-top-10": "ruleFixLeftTop10",
  "fix-audit-critical": "ruleFixAuditCritical",
} as const;

const STEP_STRINGS = {
  "track-top-query": "stepTrackTopQuery",
  "query-in-title": "stepQueryInTitle",
  "shorten-title": "stepShortenTitle",
  "write-meta-description": "stepWriteMetaDescription",
  "more-internal-links": "stepMoreInternalLinks",
  "expand-content": "stepExpandContent",
  "add-alt-texts": "stepAddAltTexts",
  "fix-lcp": "stepFixLcp",
  "fix-cls": "stepFixCls",
} as const;

export type SummaryFixKey = keyof typeof FIX_RULE_STRINGS;
export type SummaryStepKey = keyof typeof STEP_STRINGS;

/** "Diese Woche zuerst": the top fix row and the top open cards of Maßnahmen. */
export type SummaryFirstThisWeek = {
  fix: {
    key: SummaryFixKey;
    count: number;
    /** 28-day clicks of the affected pages; null without click data. */
    clicksAtStake: number | null;
  } | null;
  cards: Array<{
    url: string;
    possibleClicks: number;
    /** First open step; null when the card has none. */
    step: SummaryStepKey | null;
  }>;
  /** Link to the Maßnahmen page. */
  link: string;
};

export type RankingSummaryProps = {
  projectName: string;
  weekNumber: number;
  periodStart: string;
  periodEnd: string;
  link: string;
  serp: SummarySerp;
  /** null when the project has no Search Console data at all. */
  gsc: SummaryGsc | null;
  /** Left out when Maßnahmen has nothing to say. */
  firstThisWeek?: SummaryFirstThisWeek | null;
};

const nf = (locale: EmailLocale, digits = 0) =>
  new Intl.NumberFormat(locale === "de" ? "de-DE" : "en-GB", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

const num = (locale: EmailLocale, value: number, digits = 0) =>
  nf(locale, digits).format(value);

const dash = "—";

/** `+12` / `−3` / `±0` — the minus is U+2212, which lines up in a mono column. */
function signed(locale: EmailLocale, value: number, digits = 0): string {
  if (value === 0) return "±0";
  const body = num(locale, Math.abs(value), digits);
  return `${value > 0 ? "+" : "−"}${body}`;
}

function range(locale: EmailLocale, start: string, end: string): string {
  return `${isoDay(locale, start)} – ${isoDay(locale, end)}`;
}

/**
 * Rank deltas are signed the way a reader thinks about them: moving from 18
 * to 6 is "+12". Average position is the other way round — the number falling
 * IS the improvement — so it never renders bare, only as "0,8 better".
 */
function positionDeltaLabel(
  locale: EmailLocale,
  t: (typeof emailStrings)["de"]["rankingSummary"],
  delta: number | null,
): { text: string; dir: Direction } {
  if (delta === null) return { text: dash, dir: null };
  if (delta === 0) return { text: t.unchanged, dir: null };
  const value = num(locale, Math.abs(delta), 1);
  return delta < 0
    ? { text: fmt(t.better, { value }), dir: "up" }
    : { text: fmt(t.worse, { value }), dir: "down" };
}

function countDeltaLabel(
  locale: EmailLocale,
  t: (typeof emailStrings)["de"]["rankingSummary"],
  delta: number | null,
): { text: string; dir: Direction } {
  if (delta === null) return { text: dash, dir: null };
  if (delta === 0) return { text: t.unchanged, dir: null };
  return {
    text: signed(locale, delta),
    dir: delta > 0 ? "up" : "down",
  };
}

function keywordRows(
  locale: EmailLocale,
  t: (typeof emailStrings)["de"]["rankingSummary"],
  rows: readonly SummaryKeywordRow[],
): string[][] {
  return rows.map((row) =>
    row.movement && row.movement.kind !== "moved"
      ? crossedRow(locale, t, row, row.movement)
      : changedRow(locale, row),
  );
}

/**
 * A keyword that left or entered the list: a word for the change, no made-up
 * number, and "30+" for a place past the depth (RANKH-148).
 */
function crossedRow(
  locale: EmailLocale,
  t: (typeof emailStrings)["de"]["rankingSummary"],
  row: SummaryKeywordRow,
  movement: Exclude<RankMovement, { kind: "moved" }>,
): string[] {
  const entered = movement.kind === "entered";
  return [
    esc(row.keyword),
    change(entered ? t.moverEntered : t.moverLeft, entered ? "up" : "down"),
    figure(entered ? num(locale, movement.to) : pastDepth(movement.depth)),
    dim(row.searchVolume === null ? dash : num(locale, row.searchVolume)),
  ];
}

function changedRow(locale: EmailLocale, row: SummaryKeywordRow): string[] {
  return [
    esc(row.keyword),
    change(
      row.change === null ? dash : signed(locale, row.change),
      row.change === null
        ? null
        : row.change > 0
          ? "up"
          : row.change < 0
            ? "down"
            : null,
    ),
    figure(row.position === null ? dash : num(locale, row.position)),
    dim(row.searchVolume === null ? dash : num(locale, row.searchVolume)),
  ];
}

function firstThisWeekBlock(
  locale: EmailLocale,
  t: (typeof emailStrings)["de"]["rankingSummary"],
  first: SummaryFirstThisWeek | null | undefined,
): string {
  if (!first || (!first.fix && first.cards.length === 0)) return "";

  const rows: string[] = [];

  if (first.fix) {
    const clicks = first.fix.clicksAtStake;
    rows.push(
      alertRow({
        types: [{ label: t.firstFixTag, tone: "down" }],
        keyword: fmt(t[FIX_RULE_STRINGS[first.fix.key]], {
          count: num(locale, first.fix.count),
        }),
        detail:
          clicks === null
            ? t.firstFixNoClicks
            : fmt(t.firstFixClicks, { clicks: num(locale, clicks) }),
        right: "",
      }),
    );
  }

  for (const card of first.cards) {
    rows.push(
      alertRow({
        types: [{ label: t.firstCardTag, tone: "warn" }],
        keyword: card.url,
        detail: card.step
          ? fmt(t.firstStep, { step: t[STEP_STRINGS[card.step]] })
          : t.firstNoStep,
        right:
          card.possibleClicks < 1
            ? t.firstPossibleLow
            : fmt(t.firstPossible, {
                clicks: num(locale, card.possibleClicks),
              }),
      }),
    );
  }

  return `${sectionHead(t.firstHeading, t.firstNote)}
${rows.join("\n")}
${spacer(18)}`;
}

/** The subject line carries the week's one number, so the inbox is readable unopened. */
export function rankingSummarySubject(
  props: RankingSummaryProps,
  locale: EmailLocale,
): string {
  const t = emailStrings[locale].rankingSummary;
  const headline =
    props.serp.comparable === false && props.serp.visibilityDelta === null
      ? t.headlineUnknown
      : props.serp.quiet || props.serp.visibilityDelta === null
        ? t.headlineQuiet
        : fmt(t.headlineVisibility, {
            delta: signed(locale, props.serp.visibilityDelta, 1),
          });
  return fmt(t.subject, { projectName: props.projectName, headline });
}

export function rankingSummary(
  props: RankingSummaryProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "en";
  const t = emailStrings[locale].rankingSummary;
  const { serp, gsc } = props;

  const visibility = countDeltaLabel(
    locale,
    t,
    serp.visibilityDelta === null
      ? null
      : Math.round(serp.visibilityDelta * 10) / 10,
  );
  const avgPosition = positionDeltaLabel(locale, t, serp.avgPositionDelta);
  const top10 = countDeltaLabel(locale, t, serp.top10Delta);

  const serpStats = statCells(
    [
      {
        label: t.statVisibility,
        value:
          serp.visibility === null ? dash : num(locale, serp.visibility, 1),
        delta:
          serp.visibilityDelta === null
            ? dash
            : signed(locale, serp.visibilityDelta, 1),
        dir: visibility.dir,
      },
      {
        label: t.statAvgPosition,
        value:
          serp.avgPosition === null ? dash : num(locale, serp.avgPosition, 1),
        delta: avgPosition.text,
        dir: avgPosition.dir,
      },
      {
        label: t.statTop10,
        value: serp.top10 === null ? dash : num(locale, serp.top10),
        delta: top10.text,
        dir: top10.dir,
      },
    ],
    3,
  );

  const keywordColumns = [
    { label: t.colKeyword },
    { label: t.colChange, width: 74 },
    { label: t.colPosition, width: 54 },
    { label: t.colVolume, width: 58 },
  ];

  // Top rankings always run, movement blocks only when there is movement.
  // A quiet week is still worth opening for where the project stands.
  const movement =
    serp.comparable === false
      ? ""
      : serp.quiet
        ? `
        <mj-text padding-bottom="0">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${COLORS.inset};border:1px solid ${COLORS.hairSoft};border-radius:8px">
            <tr>
              <td align="center" style="padding:22px 20px">
                <div style="font-family:${SERIF};font-size:19px;color:${COLORS.ink}">${esc(t.quietHeading)}</div>
                <div style="margin-top:6px;font-size:13px;line-height:1.5;color:${COLORS.body}">${esc(fmt(t.quietBody, { threshold: serp.quietThreshold }))}</div>
              </td>
            </tr>
          </table>
        </mj-text>`
        : `${sectionHead(t.winners, t.vsLastWeek)}
${dataTable({ cols: keywordColumns, rows: keywordRows(locale, t, serp.winners) })}
${spacer()}
${sectionHead(t.losers, t.vsLastWeek)}
${dataTable({ cols: keywordColumns, rows: keywordRows(locale, t, serp.losers) })}
${spacer()}
${sectionHead(t.thresholds)}
${spacer(10)}
${statCells(
  [
    {
      label: t.newTop10,
      value: num(locale, serp.enteredTop10),
      delta: "",
      dir: null,
    },
    {
      label: t.newTop3,
      value: num(locale, serp.enteredTop3),
      delta: "",
      dir: null,
    },
    {
      label: t.leftTop10,
      value: num(locale, serp.leftTop10),
      delta: "",
      dir: null,
    },
  ],
  3,
)}`;

  const gscBlock = gsc
    ? `${spacer()}
${sourceBand({
  name: t.gscBand,
  color: COLORS.gsc,
  meta: fmt(t.gscBandMeta, {
    range: range(locale, gsc.periodStart, gsc.periodEnd),
  }),
})}
${statCells(
  [
    {
      label: t.statClicks,
      value: num(locale, gsc.clicks),
      delta:
        gsc.clicksDelta === null
          ? dash
          : `${signed(locale, gsc.clicksDelta, 1)} %`,
      dir:
        gsc.clicksDelta === null || gsc.clicksDelta === 0
          ? null
          : gsc.clicksDelta > 0
            ? "up"
            : "down",
    },
    {
      label: t.statImpressions,
      value: num(locale, gsc.impressions),
      delta:
        gsc.impressionsDelta === null
          ? dash
          : `${signed(locale, gsc.impressionsDelta, 1)} %`,
      dir:
        gsc.impressionsDelta === null || gsc.impressionsDelta === 0
          ? null
          : gsc.impressionsDelta > 0
            ? "up"
            : "down",
    },
    {
      label: t.statCtr,
      value: `${num(locale, gsc.ctr * 100, 2)} %`,
      delta:
        gsc.ctrDelta === null
          ? dash
          : `${signed(locale, gsc.ctrDelta * 100, 2)} pp`,
      dir:
        gsc.ctrDelta === null || gsc.ctrDelta === 0
          ? null
          : gsc.ctrDelta > 0
            ? "up"
            : "down",
    },
    {
      label: t.statAvgPosition,
      value: num(locale, gsc.position, 1),
      delta: positionDeltaLabel(locale, t, gsc.positionDelta).text,
      dir: positionDeltaLabel(locale, t, gsc.positionDelta).dir,
    },
  ],
  2,
)}
${sectionHead(t.topQueries, t.byClicks)}
${dataTable({
  cols: [
    { label: t.colQuery },
    { label: t.colClicks, width: 58 },
    { label: t.colCtr, width: 48 },
    { label: t.colAvgPosition, width: 84 },
  ],
  rows: gsc.topQueries.map((row) => [
    esc(row.query),
    figure(num(locale, row.clicks)),
    dim(`${num(locale, row.ctr * 100, 1)} %`),
    change(
      row.positionDelta === null
        ? num(locale, row.position, 1)
        : `${num(locale, row.position, 1)} ${signed(locale, -row.positionDelta, 1)}`,
      row.positionDelta === null || row.positionDelta === 0
        ? null
        : row.positionDelta < 0
          ? "up"
          : "down",
    ),
  ]),
})}`
    : "";

  return layout({
    locale,
    preview: rankingSummarySubject(props, locale),
    body: `${head({
      eyebrow: fmt(t.eyebrow, { week: props.weekNumber }),
      title: fmt(t.heading, {
        range: range(locale, props.periodStart, props.periodEnd),
      }),
      context: fmt(gsc ? t.contextBoth : t.contextSerpOnly, {
        projectName: props.projectName,
      }),
    })}
${firstThisWeekBlock(locale, t, props.firstThisWeek)}
${sourceBand({
  name: t.serpBand,
  color: COLORS.serp,
  meta: serp.asOf
    ? `${fmt(t.serpBandMeta, { trackedCount: serp.trackedCount })} · ${fmt(t.asOf, { date: isoDay(locale, serp.asOf) })}`
    : fmt(t.serpBandMeta, { trackedCount: serp.trackedCount }),
})}
${serpStats}
${
  serp.top10 === null
    ? ""
    : `${sectionHead(t.topRankings, t.bestPositions)}
${dataTable({ cols: keywordColumns, rows: keywordRows(locale, t, serp.topRankings) })}
${spacer()}
`
}${movement}
${gscBlock}
${button(t.cta, props.link)}${
      props.firstThisWeek &&
      (props.firstThisWeek.fix || props.firstThisWeek.cards.length > 0)
        ? `
${button(t.firstCta, props.firstThisWeek.link)}`
        : ""
    }
${footNote(fmt(t.footer, { projectName: props.projectName }))}`,
  });
}
