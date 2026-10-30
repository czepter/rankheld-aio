import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";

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
  const heading = fmt(t.welcome.heading, { name: props.name });

  return layout({
    locale,
    preview: heading,
    body: `
        <mj-text font-size="22px" font-weight="600" padding-bottom="16px">
          ${esc(heading)}
        </mj-text>
        <mj-text font-size="15px" padding-bottom="24px">
          ${t.welcome.intro}
        </mj-text>
        <mj-button
          href="${esc(link)}"
          background-color="#0f172a"
          color="#ffffff"
          border-radius="8px"
          font-weight="500"
          inner-padding="12px 24px"
        >
          ${t.welcome.cta}
        </mj-button>
    `,
  });
}
