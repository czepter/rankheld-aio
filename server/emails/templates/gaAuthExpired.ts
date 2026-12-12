import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";
import { button, facts, heading, notes, paragraph } from "./theme";

export type GaAuthExpiredProps = {
  name: string;
  projectName: string;
  propertyName: string;
  /** The product name of the analytics source. */
  sourceName: string;
  /** The Google account, or the address of the token connection. */
  accountLabel: string;
  /** Connected with a token rather than a Google account. */
  tokenBased: boolean;
  link: string;
};

export function gaAuthExpired(
  props: GaAuthExpiredProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "en";
  const t = emailStrings[locale];
  const source = { source: props.sourceName };
  const title = fmt(t.gaAuthExpired.heading, source);

  return layout({
    locale,
    preview: title,
    body: `${heading(title)}
${paragraph(`${fmt(t.common.hi, { name: esc(props.name) })},`)}
${paragraph(fmt(t.gaAuthExpired.intro, { ...source, projectName: esc(props.projectName) }), 4)}
${facts([
  { label: t.gaAuthExpired.project, value: props.projectName },
  {
    label: props.tokenBased ? t.gaAuthExpired.site : t.gaAuthExpired.property,
    value: props.propertyName,
  },
  {
    label: props.tokenBased
      ? t.gaAuthExpired.connection
      : t.gaAuthExpired.googleAccount,
    value: props.accountLabel,
  },
])}
${button(fmt(t.gaAuthExpired.cta, source), props.link)}
${notes([t.gaAuthExpired.note])}`,
  });
}
