import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";
import { button, heading, linkFallback, notes, paragraph } from "./theme";

export type EmailChangeProps = {
  name: string;
  oldEmail: string;
  newEmail: string;
  link: string;
  expiresInHours?: number;
};

export function emailChange(
  props: EmailChangeProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "en";
  const t = emailStrings[locale];
  const hours = props.expiresInHours ?? 1;

  return layout({
    locale,
    preview: t.emailChange.heading,
    body: `${heading(t.emailChange.heading)}
${paragraph(`${fmt(t.common.hi, { name: esc(props.name) })},`)}
${paragraph(
  fmt(t.emailChange.intro, {
    oldEmail: esc(props.oldEmail),
    newEmail: esc(props.newEmail),
  }),
  16,
)}
${button(t.emailChange.cta, props.link)}
${notes([fmt(t.emailChange.expires, { hours }), t.common.ignoreIfNotYou])}
${linkFallback(t.common.linkFallback, props.link)}`,
  });
}
