import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";
import { button, facts, heading, notes, paragraph } from "./theme";

export type GaAuthExpiredProps = {
  name: string;
  projectName: string;
  propertyName: string;
  googleAccountEmail: string;
  link: string;
};

export function gaAuthExpired(
  props: GaAuthExpiredProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "en";
  const t = emailStrings[locale];

  return layout({
    locale,
    preview: t.gaAuthExpired.heading,
    body: `${heading(t.gaAuthExpired.heading)}
${paragraph(`${fmt(t.common.hi, { name: esc(props.name) })},`)}
${paragraph(fmt(t.gaAuthExpired.intro, { projectName: esc(props.projectName) }), 4)}
${facts([
  { label: t.gaAuthExpired.project, value: props.projectName },
  { label: t.gaAuthExpired.property, value: props.propertyName },
  { label: t.gaAuthExpired.googleAccount, value: props.googleAccountEmail },
])}
${button(t.gaAuthExpired.cta, props.link)}
${notes([t.gaAuthExpired.note])}`,
  });
}
