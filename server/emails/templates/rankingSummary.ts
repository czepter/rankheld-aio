import { emailStrings, fmt, type EmailLocale } from "../i18n";
import {
  movementEnds,
  movementPlaces,
  pastDepth,
  type RankMovement,
} from "#shared/utils/rank-movement";
import { formatPointDelta } from "#shared/utils/rh-delta";
import { percentSign } from "#shared/utils/locale-tag";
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
  type TableColumn,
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
   * (RANKH-148); null or missing without one. Winners and losers carry every
   * movement, the top rankings only leaving or entering the list.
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
  /** Where the owner switches this report off. */
  reportSettingsLink: string;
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

/** "4 → 30+": the old and the new place, with "30+" past the depth. */
const ends = ({ from, to }: { from: string; to: string }) => `${from} → ${to}`;

/**
 * The two places a row can show (RANKH-148): those of its movement, else both
 * weeks' positions; null when one of them is missing.
 */
function placesOf(row: SummaryKeywordRow): { from: string; to: string } | null {
  if (row.movement) return movementEnds(row.movement);
  if (row.position === null || row.previousPosition === null) return null;
  return { from: String(row.previousPosition), to: String(row.position) };
}

const directionOf = (row: SummaryKeywordRow): Direction => {
  const places = row.movement ? movementPlaces(row.movement) : row.change;
  return places === null || places === 0 ? null : places > 0 ? "up" : "down";
};

const volumeCell = (locale: EmailLocale, row: SummaryKeywordRow) =>
  dim(row.searchVolume === null ? dash : num(locale, row.searchVolume));

/** The plain difference, "—" without one. */
const signedChange = (locale: EmailLocale, row: SummaryKeywordRow) =>
  change(
    row.change === null ? dash : signed(locale, row.change),
    directionOf(row),
  );

/**
 * Gains and losses. When every row has both places, "Änderung" names them
 * ("4 → 30+", "5 → 25") and the position column goes; otherwise a keyword
 * that left or entered the list still names its places, the others keep the
 * difference and the position.
 */
function moverTable(
  locale: EmailLocale,
  t: (typeof emailStrings)["de"]["rankingSummary"],
  rows: readonly SummaryKeywordRow[],
): string {
  const everyRowHasPlaces = rows.every((row) => placesOf(row) !== null);
  if (everyRowHasPlaces) {
    return dataTable({
      cols: [
        { label: t.colKeyword },
        { label: t.colChange, width: CHANGE_WIDTH },
        { label: t.colVolume, width: VOLUME_WIDTH, mobile: false },
      ],
      rows: rows.map((row) => [
        esc(row.keyword),
        change(ends(placesOf(row)!), directionOf(row)),
        volumeCell(locale, row),
      ]),
    });
  }
  return dataTable({
    cols: fourColumns(t),
    rows: rows.map((row) =>
      row.movement && row.movement.kind !== "moved"
        ? [
            esc(row.keyword),
            change(ends(movementEnds(row.movement)), directionOf(row)),
            figure(
              row.movement.kind === "entered"
                ? num(locale, row.movement.to)
                : pastDepth(row.movement.depth),
            ),
            volumeCell(locale, row),
          ]
        : [
            esc(row.keyword),
            signedChange(locale, row),
            figure(row.position === null ? dash : num(locale, row.position)),
            volumeCell(locale, row),
          ],
    ),
  });
}

/**
 * The top rankings: the difference and the position, and "30+ → 4" for a
 * keyword that entered the list; a first measurement or an unknown place stays
 * "—".
 */
function topRankingsTable(
  locale: EmailLocale,
  t: (typeof emailStrings)["de"]["rankingSummary"],
  rows: readonly SummaryKeywordRow[],
): string {
  return dataTable({
    cols: fourColumns(t),
    rows: rows.map((row) => [
      esc(row.keyword),
      row.movement && row.movement.kind !== "moved"
        ? change(ends(movementEnds(row.movement)), directionOf(row))
        : signedChange(locale, row),
      figure(row.position === null ? dash : num(locale, row.position)),
      volumeCell(locale, row),
    ]),
  });
}

/** Wide enough for "100+ → 99" in the mono figures. */
const CHANGE_WIDTH = 74;
const POSITION_WIDTH = 54;
const VOLUME_WIDTH = 58;

const fourColumns = (
  t: (typeof emailStrings)["de"]["rankingSummary"],
): TableColumn[] => [
  { label: t.colKeyword },
  { label: t.colChange, width: CHANGE_WIDTH },
  { label: t.colPosition, width: POSITION_WIDTH },
  { label: t.colVolume, width: VOLUME_WIDTH, mobile: false },
];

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

/**
 * A change of the visibility as the app writes it: "−3 Punkte", "+0,4 Punkte"
 * (`formatPointDelta`), since the visibility is a percentage.
 */
function pointDelta(locale: EmailLocale, delta: number | null): string {
  const t = emailStrings[locale].rankingSummary;
  return formatPointDelta(
    (_key, named, plural) =>
      fmt(plural === 1 ? t.pointOne : t.points, named as { value: string }),
    delta,
    locale,
  );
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
            delta: pointDelta(locale, props.serp.visibilityDelta),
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
          serp.visibility === null
            ? dash
            : `${num(locale, serp.visibility, 1)}${percentSign(locale)}`,
        delta: pointDelta(locale, serp.visibilityDelta),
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
${moverTable(locale, t, serp.winners)}
${spacer()}
${sectionHead(t.losers, t.vsLastWeek)}
${moverTable(locale, t, serp.losers)}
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
${topRankingsTable(locale, t, serp.topRankings)}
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
${footNote(fmt(t.footer, { projectName: props.projectName }), {
  label: t.turnOff,
  href: props.reportSettingsLink,
})}`,
  });
}
