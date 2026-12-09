import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";
import { button, heading, paragraph } from "./theme";

export type WelcomeProps = {
  name: string;
  link?: string;
};

export function welcome(
  props: WelcomeProps & { locale?: EmailLocale },
): string {
  const locale: EmailLocale = props.locale ?? "en";
  const t = emailStrings[locale];
  const link = props.link ?? "/";
  const title = fmt(t.welcome.heading, { name: props.name });

  return layout({
    locale,
    preview: title,
    body: `${heading(esc(title))}
${paragraph(t.welcome.intro, 16)}
${button(t.welcome.cta, link)}`,
  });
}
