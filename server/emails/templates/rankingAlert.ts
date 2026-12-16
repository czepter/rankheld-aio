import { emailStrings, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";
import {
  alertRow,
  button,
  footNote,
  head,
  isoDay,
  type AlertTone,
} from "./ranking-parts";

/**
 * The ten things a ranking alert can be. Deliberately a union in code, not
 * a database enum — see the project's no-DB-enums rule.
 */
export type RankingAlertKind =
  | "drop"
  | "gain"
  | "entered_top3"
  | "reentered_top3"
  | "left_top3"
  | "entered_top10"
  | "reentered_top10"
  | "left_top10"
  | "overtaken"
  | "lost";

/**
 * How a keyword has been jumping around over its last `measurements`
 * measurements: the range of its ranked positions, and whether it also
 * dropped out of the results at times.
 */
export type PositionVolatility = {
  best: number;
  worst: number;
  unranked: boolean;
  measurements: number;
};

export type RankingAlertItem = {
  kind: RankingAlertKind;
  keyword: string;
  /** null when the keyword was unranked before or after the move. */
  previousPosition: number | null;
  position: number | null;
  searchVolume: number | null;
  /**
   * UTC day (`YYYY-MM-DD`) of the measurement that raised the alert. It can be
   * older than the mail: a measurement is only evaluated once it has settled.
   */
  measuredOn: string;
  /**
   * Set on `overtaken`, and on a movement alert when a competitor passed the
   * keyword on the same night: the row then carries both labels instead of
   * the keyword appearing twice.
   */
  competitorDomain?: string;
  competitorPosition?: number;
  /** Set when the keyword's recent ranks jump around; see `detectVolatility`. */
  volatility?: PositionVolatility;
};

export type RankingAlertProps = {
  projectName: string;
  /** Already formatted for the owner's locale by the caller. */
  timestamp: string;
  link: string;
  threshold: number;
  alerts: RankingAlertItem[];
};

const TONES: Record<RankingAlertKind, AlertTone> = {
  drop: "down",
  gain: "up",
  entered_top3: "up",
  reentered_top3: "up",
  left_top3: "down",
  entered_top10: "up",
  reentered_top10: "up",
  left_top10: "down",
  overtaken: "warn",
  lost: "down",
};

const LABEL_KEYS = {
  drop: "typeDrop",
  gain: "typeGain",
  entered_top3: "typeEnteredTop3",
  reentered_top3: "typeReenteredTop3",
  left_top3: "typeLeftTop3",
  entered_top10: "typeEnteredTop10",
  reentered_top10: "typeReenteredTop10",
  left_top10: "typeLeftTop10",
  overtaken: "typeOvertaken",
  lost: "typeLost",
} as const satisfies Record<RankingAlertKind, string>;

const dash = "—";

const num = (locale: EmailLocale, value: number) =>
  new Intl.NumberFormat(locale === "de" ? "de-DE" : "en-GB").format(value);

const pos = (locale: EmailLocale, value: number | null) =>
  value === null ? dash : num(locale, value);

/**
 * "4 → 17" — the whole alert in five characters, which is what the eye lands
 * on. An `overtaken` row can carry an unchanged own rank (you held 13 and were
 * passed anyway); "13 → 13" reads like a bug, so a standstill prints the bare
 * position and lets the detail line carry the news.
 */
const move = (locale: EmailLocale, item: RankingAlertItem) =>
  item.previousPosition !== null && item.previousPosition === item.position
    ? pos(locale, item.position)
    : `${pos(locale, item.previousPosition)} → ${pos(locale, item.position)}`;

function detail(
  locale: EmailLocale,
  t: (typeof emailStrings)["de"]["rankingAlert"],
  item: RankingAlertItem,
): string {
  const parts: string[] = [];
  if (item.competitorDomain !== undefined) {
    parts.push(
      fmt(t.detailOvertake, {
        competitor: item.competitorDomain,
        competitorPosition: pos(locale, item.competitorPosition ?? null),
        position: pos(locale, item.position),
      }),
    );
  }
  // A bare overtake is about the competitor; the volume only matters when
  // the row is about our own move.
  if (item.kind !== "overtaken") {
    parts.push(
      item.searchVolume === null
        ? t.detailNoVolume
        : fmt(t.detailVolume, { volume: num(locale, item.searchVolume) }),
    );
  }
  return fmt(t.detailMeasured, {
    detail: parts.join(" · "),
    date: isoDay(locale, item.measuredOn),
  });
}

/** The volatility hint under the detail line, or undefined for a calm keyword. */
function volatilityNote(
  locale: EmailLocale,
  t: (typeof emailStrings)["de"]["rankingAlert"],
  item: RankingAlertItem,
): string | undefined {
  const v = item.volatility;
  if (!v) return undefined;
  const vars = {
    best: num(locale, v.best),
    worst: num(locale, v.worst),
    count: v.measurements,
  };
  if (v.best === v.worst) {
    return fmt(v.unranked ? t.volatileSingleUnranked : t.volatileSingle, vars);
  }
  return fmt(v.unranked ? t.volatileRangeUnranked : t.volatileRange, vars);
}

/** The row's labels: the move first, then the overtake when both happened. */
function labels(
  t: (typeof emailStrings)["de"]["rankingAlert"],
  item: RankingAlertItem,
): { label: string; tone: AlertTone }[] {
  const own = { label: t[LABEL_KEYS[item.kind]], tone: TONES[item.kind] };
  return item.kind !== "overtaken" && item.competitorDomain !== undefined
    ? [own, { label: t.typeOvertaken, tone: TONES.overtaken }]
    : [own];
}

/**
 * The subject names the single worst alert and counts the rest, so a phone
 * notification is actionable without opening anything.
 */
export function rankingAlertSubject(
  props: RankingAlertProps,
  locale: EmailLocale,
): string {
  const t = emailStrings[locale].rankingAlert;
  const [first, ...rest] = props.alerts;
  if (!first) {
    return fmt(t.subject, {
      projectName: props.projectName,
      headline: t.context,
    });
  }

  const lead = fmt(t.headlineDrop, {
    keyword: first.keyword,
    move: move(locale, first),
  });
  const headline =
    rest.length === 0
      ? lead
      : rest.length === 1
        ? fmt(t.headlineMoreOne, { headline: lead })
        : fmt(t.headlineMore, { headline: lead, count: rest.length });

  return fmt(t.subject, { projectName: props.projectName, headline });
}

export function rankingAlert(
  props: RankingAlertProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "en";
  const t = emailStrings[locale].rankingAlert;

  const rows = props.alerts
    .map((item) =>
      alertRow({
        types: labels(t, item),
        keyword: item.keyword,
        detail: detail(locale, t, item),
        note: volatilityNote(locale, t, item),
        right: move(locale, item),
      }),
    )
    .join("\n");

  return layout({
    locale,
    preview: rankingAlertSubject(props, locale),
    body: `${head({
      eyebrow: fmt(t.eyebrow, { timestamp: props.timestamp }),
      title:
        props.alerts.length === 1
          ? fmt(t.headingOne, { projectName: props.projectName })
          : fmt(t.headingMany, {
              count: props.alerts.length,
              projectName: props.projectName,
            }),
      context: t.context,
    })}
${rows}
${button(t.cta, props.link)}
${footNote(fmt(t.footer, { threshold: props.threshold }))}`,
  });
}
