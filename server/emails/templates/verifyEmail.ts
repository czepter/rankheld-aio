import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";
import { button, heading, linkFallback, notes, paragraph } from "./theme";

export type VerifyEmailProps = {
  name: string;
  link: string;
  expiresInHours?: number;
};

export function verifyEmail(
  props: VerifyEmailProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "en";
  const t = emailStrings[locale];
  const hours = props.expiresInHours ?? 24;

  return layout({
    locale,
    preview: t.verifyEmail.heading,
    body: `${heading(t.verifyEmail.heading)}
${paragraph(`${fmt(t.common.hi, { name: esc(props.name) })},`)}
${paragraph(t.verifyEmail.intro, 16)}
${button(t.verifyEmail.cta, props.link)}
${notes([fmt(t.verifyEmail.expires, { hours }), t.common.ignoreIfNotYou])}
${linkFallback(t.common.linkFallback, props.link)}`,
  });
}
