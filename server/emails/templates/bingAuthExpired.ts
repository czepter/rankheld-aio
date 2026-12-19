import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";
import { button, facts, heading, notes, paragraph } from "./theme";

export type BingAuthExpiredProps = {
  name: string;
  projectName: string;
  siteUrl: string;
  accountEmail: string;
  link: string;
};

export function bingAuthExpired(
  props: BingAuthExpiredProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "en";
  const t = emailStrings[locale];

  return layout({
    locale,
    preview: t.bingAuthExpired.heading,
    body: `${heading(t.bingAuthExpired.heading)}
${paragraph(`${fmt(t.common.hi, { name: esc(props.name) })},`)}
${paragraph(fmt(t.bingAuthExpired.intro, { projectName: esc(props.projectName) }), 4)}
${facts([
  { label: t.bingAuthExpired.project, value: props.projectName },
  { label: t.bingAuthExpired.site, value: props.siteUrl },
  { label: t.bingAuthExpired.account, value: props.accountEmail },
])}
${button(t.bingAuthExpired.cta, props.link)}
${notes([t.bingAuthExpired.note])}`,
  });
}
