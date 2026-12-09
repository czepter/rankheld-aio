import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";
import { button, heading, linkFallback, notes, paragraph } from "./theme";

export type PasswordResetProps = {
  name: string;
  link: string;
  expiresInHours?: number;
};

export function passwordReset(
  props: PasswordResetProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "en";
  const t = emailStrings[locale];
  const hours = props.expiresInHours ?? 1;

  return layout({
    locale,
    preview: t.passwordReset.heading,
    body: `${heading(t.passwordReset.heading)}
${paragraph(`${fmt(t.common.hi, { name: esc(props.name) })},`)}
${paragraph(t.passwordReset.intro, 16)}
${button(t.passwordReset.cta, props.link)}
${notes([fmt(t.passwordReset.expires, { hours }), t.common.ignoreIfNotYou])}
${linkFallback(t.common.linkFallback, props.link)}`,
  });
}
