import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";
import { button, facts, heading, notes, paragraph } from "./theme";

export type GscAuthExpiredProps = {
  name: string;
  projectName: string;
  propertyUrl: string;
  googleAccountEmail: string;
  link: string;
};

export function gscAuthExpired(
  props: GscAuthExpiredProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "en";
  const t = emailStrings[locale];

  return layout({
    locale,
    preview: t.gscAuthExpired.heading,
    body: `${heading(t.gscAuthExpired.heading)}
${paragraph(`${fmt(t.common.hi, { name: esc(props.name) })},`)}
${paragraph(fmt(t.gscAuthExpired.intro, { projectName: esc(props.projectName) }), 4)}
${facts([
  { label: t.gscAuthExpired.project, value: props.projectName },
  { label: t.gscAuthExpired.property, value: props.propertyUrl },
  { label: t.gscAuthExpired.googleAccount, value: props.googleAccountEmail },
])}
${button(t.gscAuthExpired.cta, props.link)}
${notes([t.gscAuthExpired.note])}`,
  });
}
