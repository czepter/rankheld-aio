import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";
import { button, facts, heading, notes, paragraph } from "./theme";

/**
 * To the admins, once per UTC day: due rank checks that got no task even after
 * the last catch-up attempt (RANKH-161).
 */
export type SerpCatchUpProps = {
  /** Units still without a task, those held at a spend limit not counted. */
  missing: number;
  /** `YYYY-MM-DD`, the UTC day the measurements are missing for. */
  date: string;
  /** `HH:MM`, UTC, of the last catch-up attempt. */
  lastAttempt: string;
  /** The last error of the day, already scrubbed and shortened; null if none was recorded. */
  lastError: string | null;
  link: string;
};

export function serpCatchUpSubject(
  props: SerpCatchUpProps,
  locale: EmailLocale,
): string {
  const t = emailStrings[locale].serpCatchUp;
  return fmt(props.missing === 1 ? t.subjectOne : t.subject, {
    count: props.missing,
    date: props.date,
  });
}

export function serpCatchUp(
  props: SerpCatchUpProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "en";
  const t = emailStrings[locale].serpCatchUp;
  const intro = fmt(props.missing === 1 ? t.introOne : t.intro, {
    count: props.missing,
    date: props.date,
    lastAttempt: props.lastAttempt,
  });

  return layout({
    locale,
    preview: esc(serpCatchUpSubject(props, locale)),
    body: `${heading(esc(t.heading))}
${paragraph(esc(intro), 4)}
${facts([
  { label: t.missing, value: String(props.missing) },
  { label: t.date, value: props.date },
  { label: t.lastError, value: props.lastError ?? t.noError },
])}
${button(t.cta, props.link)}
${notes([t.note])}`,
  });
}
