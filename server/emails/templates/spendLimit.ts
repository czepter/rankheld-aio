import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";
import { button, facts, heading, notes, paragraph } from "./theme";

export type SpendLimitProps = {
  scope: "project_month" | "instance_day" | "instance_month";
  /** 80 or 100. */
  threshold: 80 | 100;
  /** The project the limit belongs to; null for the instance limits. */
  projectName: string | null;
  limitUsd: number;
  usedUsd: number;
  /** `YYYY-MM-DD` for a day limit, `YYYY-MM` for a month limit. */
  period: string;
  link: string;
};

const usd = (value: number, locale: EmailLocale) =>
  new Intl.NumberFormat(locale === "de" ? "de-DE" : "en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(value);

function scopeLabel(props: SpendLimitProps, locale: EmailLocale): string {
  const t = emailStrings[locale].spendLimit;
  if (props.scope === "project_month") {
    return fmt(t.scopeProjectMonth, { projectName: props.projectName ?? "" });
  }
  return props.scope === "instance_day"
    ? t.scopeInstanceDay
    : t.scopeInstanceMonth;
}

export function spendLimitSubject(
  props: SpendLimitProps,
  locale: EmailLocale,
): string {
  const t = emailStrings[locale].spendLimit;
  return fmt(t.subject, {
    level: props.threshold === 100 ? t.levelReached : t.levelWarning,
    scopeLabel: scopeLabel(props, locale),
  });
}

export function spendLimit(
  props: SpendLimitProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "en";
  const t = emailStrings[locale].spendLimit;
  const label = scopeLabel(props, locale);

  return layout({
    locale,
    preview: esc(spendLimitSubject(props, locale)),
    body: `${heading(esc(fmt(t.heading, { percent: props.threshold })))}
${paragraph(esc(fmt(t.intro, { percent: props.threshold, scopeLabel: label, period: props.period })), 4)}
${facts([
  { label: t.limit, value: usd(props.limitUsd, locale) },
  { label: t.used, value: usd(props.usedUsd, locale) },
  { label: t.period, value: props.period },
])}
${button(t.cta, props.link)}
${notes([props.threshold === 100 ? t.noteReached : t.noteWarning])}`,
  });
}
