import { emailStrings, esc, fmt, type EmailLocale } from "../i18n";
import { layout } from "./layout";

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
    body: `
        <mj-text font-size="22px" font-weight="600" padding-bottom="16px">
          ${t.emailChange.heading}
        </mj-text>
        <mj-text font-size="15px" padding-bottom="8px">
          ${fmt(t.common.hi, { name: esc(props.name) })},
        </mj-text>
        <mj-text font-size="15px" padding-bottom="24px">
          ${fmt(t.emailChange.intro, {
            oldEmail: esc(props.oldEmail),
            newEmail: esc(props.newEmail),
          })}
        </mj-text>
        <mj-button
          href="${esc(props.link)}"
          background-color="#0f172a"
          color="#ffffff"
          border-radius="8px"
          font-weight="500"
          inner-padding="12px 24px"
        >
          ${t.emailChange.cta}
        </mj-button>
        <mj-text font-size="13px" color="#64748b" padding-top="16px" padding-bottom="4px">
          ${fmt(t.emailChange.expires, { hours })}
        </mj-text>
        <mj-text font-size="13px" color="#64748b">
          ${t.common.ignoreIfNotYou}
        </mj-text>
    `,
  });
}
